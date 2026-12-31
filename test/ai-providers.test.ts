import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { code } from './helpers';
import { startFakeAi, type Replier } from './fake-ai';
import type { ProviderId } from '../src/shared/types';
import { createProviders, type Connection, type Question } from '../src/main/ai/providers';
const closers: (() => void)[] = []; after(() => closers.forEach((c) => c()));
const setup = async (reply: Replier) => { const ai = await startFakeAi(reply); closers.push(ai.close); return { ai, p: createProviders({ endpoints: ai.endpoints }) }; };
const ALL: ProviderId[] = ['claude', 'openai', 'google', 'compatible'];
const MODELS = { claude: 'claude-opus-5-6', openai: 'gpt-6.3-astra', google: 'gemini-3.8-flash', compatible: 'local' };
const opts = (ai: { base: string }, provider: ProviderId, extra?: Partial<Connection & Question>) => ({ provider, model: MODELS[provider], key: 'test-key-123', baseURL: `${ai.base}/v1`, system: 'SYS', prompt: 'ASK', ...extra });
const schema = { type: 'object', properties: { a: { type: 'string' } }, required: ['a'], additionalProperties: false };

for (const provider of ALL) {
  test(`${provider}: text, with the instructions, prompt and key where that API expects them`, async () => {
    const { ai, p } = await setup(() => 'Hello');
    assert.equal(await p.generate(opts(ai, provider)), 'Hello');
    const { body, headers } = ai.seen[0];
    assert.match(JSON.stringify(body), /SYS/); assert.match(JSON.stringify(body), /ASK/);
    assert.match(`${headers['x-api-key']} ${headers.authorization} ${headers['x-goog-api-key']}`, /test-key-123/);
  });
  test(`${provider}: structured answers are parsed`, async () => {
    const { ai, p } = await setup(() => '{"a":"1"}');
    assert.deepEqual(await p.generate(opts(ai, provider, { schema })), { a: '1' });
    assert.match(JSON.stringify(ai.seen[0].body), /additionalProperties/);
  });
  test(`${provider}: a refused key is explained without repeating it`, async () => {
    const { ai, p } = await setup(() => ({ status: 401, body: { error: { message: 'bad key test-key-123', code: 401, status: 'UNAUTHENTICATED' } } }));
    await assert.rejects(p.generate(opts(ai, provider)), (e: Error) => code('AI_KEY')(e) && !e.message.includes('test-key-123'));
  });
  test(`${provider}: models can be listed`, async () => {
    const { ai, p } = await setup(() => '');
    const names = await p.listModels(opts(ai, provider));
    assert.ok(names.length >= 1); assert.ok(!names.includes('embed'));
    if (provider === 'openai') assert.ok(!names.includes('text-embedding-9'));
  });
}
test('OpenAI is told not to store the request', async () => { const { ai, p } = await setup(() => 'x'); await p.generate(opts(ai, 'openai')); assert.equal(ai.seen[0].body.store, false); });
test('Claude gets a refusal fallback only on models that take one', async () => {
  const { ai, p } = await setup(() => 'x'); await p.generate(opts(ai, 'claude')); await p.generate(opts(ai, 'claude', { model: 'claude-haiku-4-5' }));
  assert.equal(ai.seen[0].body.fallbacks, 'default'); assert.equal(ai.seen[1].body.fallbacks, undefined); assert.equal(ai.seen[1].body.output_config, undefined);
});
test('cut-off, refused and blocked answers are errors, never half a result', async () => {
  const cases: Partial<Record<ProviderId, object>> = { openai: { status: 'incomplete', incomplete_details: { reason: 'max_output_tokens' }, output: [] }, google: { promptFeedback: { blockReason: 'SAFETY' } }, compatible: { choices: [{ index: 0, finish_reason: 'length', message: { role: 'assistant', content: 'ha' } }] } };
  for (const [provider, raw] of Object.entries(cases) as [ProviderId, object][]) { const { ai, p } = await setup(() => ({ raw })); await assert.rejects(p.generate(opts(ai, provider)), (e: { code?: string }) => /^AI_/.test(e.code ?? ''), provider); }
});
test('servers without schema support still work, and fenced JSON is accepted', async () => {
  const { ai, p } = await setup((_k, body) => (body.response_format ? { status: 400, body: { error: { message: 'response_format unsupported' } } } : '```json\n{"a":"2"}\n```'));
  assert.deepEqual(await p.generate(opts(ai, 'compatible', { schema })), { a: '2' });
});
test('text that is not the requested JSON is an error', async () => { const { ai, p } = await setup(() => 'Sure! Here'); await assert.rejects(p.generate(opts(ai, 'compatible', { schema })), code('AI_ANSWER')); });
test('a request can be stopped', async () => { const { ai, p } = await setup(() => new Promise<string>(() => {})); const c = new AbortController(); setTimeout(() => c.abort(), 80); await assert.rejects(p.generate(opts(ai, 'openai', { signal: c.signal })), code('AI_STOPPED')); });
test('a key is never sent over plain http to another computer', async () => { const { ai, p } = await setup(() => 'x'); await assert.rejects(p.generate(opts(ai, 'compatible', { baseURL: 'http://example.test/v1' })), code('AI_ADDRESS')); });
