import { fail, GitError, messageOf } from '../git/run';
import type { ProviderId } from '../../shared/types';

export interface Connection { provider: ProviderId; model: string; baseURL: string; key: string | null }
export interface Question { system: string; prompt: string; schema?: Record<string, unknown>; effort?: 'low' | 'medium' | 'high'; signal?: AbortSignal }
/** One question, one answer. With a schema the answer is parsed JSON, otherwise text. */
export type Generate = (question: Question) => Promise<unknown>;
/** One provider, ready to use. */
interface Service { ask(question: Question): Promise<string | null | undefined>; models(): Promise<string[]> }
type Options = Partial<Connection> & Pick<Connection, 'provider'>;
export type Providers = ReturnType<typeof createProviders>;

// The libraries load on first use, so they don't slow down opening the app.
const PROVIDERS: Record<ProviderId, { name: string; model: string; endpoint: string | null }> = {
  claude: { name: 'Claude', model: 'claude-opus-5-6', endpoint: 'https://api.anthropic.com' },
  openai: { name: 'OpenAI', model: 'gpt-6.3-astra', endpoint: 'https://api.openai.com/v1' },
  google: { name: 'Google Gemini', model: 'gemini-3.8-flash', endpoint: 'https://generativelanguage.googleapis.com' },
  compatible: { name: 'Other server', model: '', endpoint: null },
};
const TIMEOUT = 5 * 60_000;
/** Claude models that take an effort level and the server-side fallback for refused requests. */
const CLAUDE_WITH_FALLBACK = /^claude-(opus-5(-[56])?|sonnet-5-[56]|fable-5-[12])$/;
const CLAUDE_WITH_EFFORT = /^claude-(opus-(5|4-[678])|sonnet-(5|4-6)|fable-5|haiku-5)/;

const cutOff = (): never => fail('AI_ANSWER', 'The answer was cut off because it got too long. Try with fewer or smaller files.');
const refused: () => never = () => fail('AI_REFUSED', 'The AI declined this request.');

const checkAddress = (address: string, hasKey: boolean) => {
  let url: URL;
  try { url = new URL(address); } catch { fail('AI_ADDRESS', 'Enter the server address, such as http://localhost:11434/v1.'); }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && (local || !hasKey)))
    fail('AI_ADDRESS', 'A key is only sent over https, or to a server on this computer. Change the address or remove the key.');
};

/** The HTTP status the libraries put on their errors, or a network error's code. */
const statusOf = (e: unknown) => { const { status, code } = Object(e) as { status?: unknown; code?: unknown }; return status ?? code; };

const parseJson = (text: string): unknown => {
  const bare = text.trim().replace(/^```(?:json)?\s*\n([\s\S]*?)\n?```$/, '$1');
  try { return JSON.parse(bare); } catch { return fail('AI_ANSWER', 'The AI did not answer in the expected form. Try again, or choose another model.'); }
};

const createProviders = ({ endpoints = {} }: { endpoints?: Partial<Record<ProviderId, string>> } = {}) => {
  const at = (provider: ProviderId) => endpoints[provider] ?? PROVIDERS[provider].endpoint ?? undefined;
  const idsOf = async (list: AsyncIterable<{ id: string }>) => { const ids: string[] = []; for await (const m of list) ids.push(m.id); return ids; };
  const openAi = (options: { baseURL?: string; apiKey?: string }) => {
    const { default: OpenAI } = require('openai') as typeof import('openai');
    return new OpenAI({ ...options, timeout: TIMEOUT });
  };

  const services: Record<ProviderId, (options: Options) => Service> = {
    claude: ({ key, model = '' }) => {
      const { default: Anthropic } = require('@anthropic-ai/sdk') as typeof import('@anthropic-ai/sdk');
      // Without a saved key the library looks for ANTHROPIC_API_KEY or an `ant auth login` sign-in.
      const client = new Anthropic({ baseURL: at('claude'), timeout: TIMEOUT, ...(key && { apiKey: key, authToken: null }) });
      return {
        ask: async ({ system, prompt, schema, effort, signal }) => {
          const output = { ...(CLAUDE_WITH_EFFORT.test(model) && { effort }), ...(schema && { format: { type: 'json_schema' as const, schema } }) };
          const message = await client.beta.messages.stream({
            model, system, max_tokens: 32000, messages: [{ role: 'user', content: prompt }],
            ...(Object.keys(output).length && { output_config: output }),
            ...(CLAUDE_WITH_FALLBACK.test(model) && { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' as const }),
          }, { signal }).finalMessage();
          if (message.stop_reason === 'refusal') refused();
          if (message.stop_reason === 'max_tokens') cutOff();
          if (message.stop_reason !== 'end_turn') fail('AI_ANSWER', 'Claude could not finish this answer. Try again.');
          return message.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('');
        },
        models: () => idsOf(client.models.list()),
      };
    },
    openai: ({ key, model = '' }) => {
      const client = openAi({ baseURL: at('openai'), apiKey: key ?? undefined });
      return {
        ask: async ({ system, prompt, schema, signal }) => {
          const r = await client.responses.create({
            model, instructions: system, input: prompt, store: false,
            ...(schema && { text: { format: { type: 'json_schema' as const, name: 'answer', schema, strict: true } } }),
          }, { signal });
          if (r.output?.some((o) => o.type === 'message' && o.content.some((c) => c.type === 'refusal'))) refused();
          if (r.status === 'incomplete') return r.incomplete_details?.reason === 'content_filter' ? refused() : cutOff();
          return r.output_text;
        },
        models: async () => (await idsOf(client.models.list())).filter((n) => /^(gpt-|o\d)/.test(n) && !/audio|image|realtime|transcribe|tts|search|instruct/.test(n)).sort().reverse(),
      };
    },
    compatible: ({ key, model = '', baseURL = '' }) => {
      checkAddress(baseURL, !!key);
      const client = openAi({ baseURL, apiKey: key || 'none' });
      return {
        ask: async ({ system, prompt, schema, signal }) => {
          const send = (format?: { type: 'json_schema'; json_schema: { name: string; schema: Record<string, unknown>; strict: boolean } }) => client.chat.completions.create({
            model, messages: [{ role: 'system', content: system }, { role: 'user', content: prompt }], ...(format && { response_format: format }),
          }, { signal });
          const first = async () => {
            if (!schema) return send();
            try { return await send({ type: 'json_schema', json_schema: { name: 'answer', schema, strict: true } }); } catch (e) {
              if (statusOf(e) !== 400) throw e; // some servers don't know this option; the instructions still ask for JSON
              return send();
            }
          };
          const [choice] = (await first()).choices ?? [];
          if (choice?.finish_reason === 'length') cutOff();
          if (choice?.finish_reason === 'content_filter' || choice?.message?.refusal) refused();
          return choice?.message?.content ?? '';
        },
        models: () => idsOf(client.models.list()),
      };
    },
    google: ({ key, model = '' }) => {
      const { GoogleGenAI } = require('@google/genai') as typeof import('@google/genai');
      const client = new GoogleGenAI({ apiKey: key ?? undefined, vertexai: false, httpOptions: { baseUrl: at('google'), timeout: TIMEOUT } });
      return {
        ask: async ({ system, prompt, schema, signal }) => {
          const r = await client.models.generateContent({
            model, contents: prompt,
            config: { systemInstruction: system, abortSignal: signal, ...(schema && { responseMimeType: 'application/json', responseJsonSchema: schema }) },
          });
          const [candidate] = r.candidates ?? [];
          if (r.promptFeedback?.blockReason || !candidate) return refused();
          if (candidate.finishReason === 'MAX_TOKENS') cutOff();
          if (candidate.finishReason && candidate.finishReason !== 'STOP') refused();
          return (candidate.content?.parts ?? []).filter((p) => p.text && !p.thought).map((p) => p.text).join('');
        },
        models: async () => {
          const names: string[] = [];
          for await (const m of await client.models.list()) if (m.name && (!m.supportedActions || m.supportedActions.includes('generateContent'))) names.push(m.name.replace(/^models\//, ''));
          return names;
        },
      };
    },
  };

  /** Turns every library's errors into one plain sentence, without ever repeating the key. */
  const explain = (e: unknown, { provider, model, key }: Options, signal?: AbortSignal) => {
    if (signal?.aborted) return new GitError('Stopped.', { code: 'AI_STOPPED' });
    if (e instanceof GitError) return e;
    const { name } = PROVIDERS[provider];
    const status = statusOf(e);
    const detail = messageOf(e);
    const say = (code: string, text: string) => new GitError(text, { code });
    if (status === 401 || status === 403 || /API key not valid|API_KEY_INVALID|authentication method|Missing credentials/i.test(detail)) return say('AI_KEY', `${name} did not accept the key. Check it under Settings, AI.`);
    if (status === 402 || /credit balance|insufficient_quota|billing/i.test(detail)) return say('AI_QUOTA', `Your ${name} account has no credit left for this request.`);
    if (status === 429) return say('AI_QUOTA', `${name} is limiting your requests right now. Wait a little and try again.`);
    if (status === 404) return say('AI_MODEL', `${name} doesn't know the model “${model}”. Choose another under Settings, AI.`);
    if (typeof status !== 'number') return say('AI_NETWORK', `Couldn't reach ${name}. Check your connection${provider === 'compatible' ? ' and the server address' : ''}.`);
    const clean = (key ? detail.replaceAll(key, '***') : detail).slice(0, 300);
    return say('AI_ERROR', `${name} reported a problem (${status}): ${clean}`);
  };
  const guarded = async <T>(options: Options, signal: AbortSignal | undefined, work: (service: Service) => Promise<T>) => {
    const { provider, key } = options;
    if (!Object.hasOwn(services, provider)) fail('AI_OFF', 'Choose an AI provider under Settings, AI first.');
    if (!key && (provider === 'openai' || provider === 'google')) fail('AI_KEY', `Add your ${PROVIDERS[provider].name} key under Settings, AI first.`);
    try { return await work(services[provider](options)); } catch (e) { throw explain(e, options, signal); }
  };

  return {
    /** One question, one answer. With a schema the answer is parsed JSON, otherwise text. */
    generate: (options: Options & Question) => guarded(options, options.signal, async (service): Promise<unknown> => {
      if (!options.model) fail('AI_MODEL', 'Choose a model under Settings, AI first.');
      const text = await service.ask({ effort: 'low', ...options });
      if (!text?.trim()) return fail('AI_ANSWER', 'The AI sent an empty answer. Try again.');
      return options.schema ? parseJson(text) : text;
    }),
    listModels: (options: Options) => guarded(options, undefined, (service) => service.models()),
  };
};
export { createProviders, PROVIDERS };
