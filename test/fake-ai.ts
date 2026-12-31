import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { ProviderId } from '../src/shared/types';

/** What the app sent. The body differs per provider, so tests look up what they need. */
interface Sent { kind: ProviderId; url: string; headers: http.IncomingHttpHeaders; body: Record<string, unknown> }
type Reply = string | { status: number; body: unknown } | { raw: unknown };
export type Replier = (kind: ProviderId, body: Record<string, unknown>) => Reply | Promise<Reply>;
/** A local stand-in for all providers. `reply(kind, body)` returns the text to answer, or { status, body } for an error. */
const startFakeAi = async (reply: Replier) => {
  const seen: Sent[] = [];
  const server = http.createServer(async (req, res) => {
    let raw = ''; for await (const c of req) raw += c;
    const body = raw ? JSON.parse(raw) : null; const url = (req.url ?? '').split('?')[0];
    const json = (value: unknown, status = 200) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(value)); };
    const kind: ProviderId = url.startsWith('/claude') ? 'claude' : url.startsWith('/google') ? 'google' : url.startsWith('/openai') ? 'openai' : 'compatible';
    seen.push({ kind, url, headers: req.headers, body });
    if (req.method === 'GET') {
      if (kind === 'claude') return json({ data: [{ type: 'model', id: 'claude-opus-5-6', display_name: 'Opus', created_at: '2026-01-01T00:00:00Z' }], has_more: false, first_id: null, last_id: null });
      if (kind === 'google') return json({ models: [{ name: 'models/gemini-3.8-flash', supportedGenerationMethods: ['generateContent'] }, { name: 'models/embed', supportedGenerationMethods: ['embedContent'] }] });
      return json({ object: 'list', data: [{ id: 'gpt-6.3-astra', object: 'model' }, { id: 'text-embedding-9', object: 'model' }] });
    }
    const answer = await reply(kind, body);
    if (typeof answer !== 'string') return 'status' in answer ? json(answer.body, answer.status) : json(answer.raw);
    if (kind === 'openai') return json({ id: 'r', object: 'response', status: 'completed', output: [{ type: 'message', id: 'm', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text: answer, annotations: [] }] }] });
    if (kind === 'compatible') return json({ id: 'c', object: 'chat.completion', choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: answer } }] });
    if (kind === 'google') return json({ candidates: [{ finishReason: 'STOP', content: { role: 'model', parts: [{ text: 'hidden', thought: true }, { text: answer }] } }] });
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    const send = (type: string, data: object) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
    send('message_start', { message: { id: 'm', type: 'message', role: 'assistant', model: body.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } });
    send('content_block_start', { index: 0, content_block: { type: 'text', text: '' } });
    send('content_block_delta', { index: 0, delta: { type: 'text_delta', text: answer } });
    send('content_block_stop', { index: 0 });
    send('message_delta', { delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 2 } });
    send('message_stop', {}); res.end();
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { seen, base, endpoints: { claude: `${base}/claude`, openai: `${base}/openai/v1`, google: `${base}/google` }, close: () => { server.closeAllConnections(); server.close(); } };
};
export { startFakeAi };
