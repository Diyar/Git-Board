// Fills a temporary folder with invented repos and opens Git Board on them. Your own board and git settings are not touched.
//   npm run demo                         look around in the demo
//   npm run demo -- --shots docs         save the pictures of the README and close
//   npm run demo -- --app "path/to/app"  use a built app instead of the code
import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs, promisify } from 'node:util';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const { values: options } = parseArgs({ options: { shots: { type: 'string' }, app: { type: 'string' } } });
const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'git-board-demo-'));
process.on('exit', () => { try { fs.rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch { /* the system clears its temporary folder */ } });
process.on('SIGINT', () => process.exit(1));

// The demo has its own git settings, so the pictures show no real name and signing or hooks can't get in the way.
const gitconfig = path.join(folder, 'gitconfig');
fs.writeFileSync(gitconfig, '[user]\n\tname = Robin Hale\n\temail = robin@example.com\n[init]\n\tdefaultBranch = main\n[core]\n\tautocrlf = false\n');
const env: NodeJS.ProcessEnv = { ...process.env, GIT_CONFIG_GLOBAL: gitconfig, GIT_CONFIG_NOSYSTEM: '1', GIT_BOARD_DATA: path.join(folder, 'data') };
delete env.ELECTRON_RUN_AS_NODE;

const run = promisify(execFile);
const git = (cwd: string, ...args: string[]) => run('git', args, { cwd, env });

type Files = Record<string, string>;
interface DemoCommit { on: string; from?: string; merge?: string; by: string; ago: number; say: string; files?: Files }
interface DemoRepo {
  name: string; commits: DemoCommit[]; current: string; edits?: Files; stash?: Files;
  /** Local branches that are this many commits ahead of, or behind, their remote copy. */
  ahead?: Record<string, number>; behind?: Record<string, number>;
  /** Never pushed. */
  localOnly?: string[];
  protected?: string[]; sequence?: { name: string; steps: [from: string, into: string][] };
}
const people: Record<string, string> = { robin: 'Robin Hale', mina: 'Mina Okafor', jonas: 'Jonas Lind', priya: 'Priya Nair' };

/** All commits go in with one git command: a command per commit would take minutes on Windows. */
const history = (commits: DemoCommit[]) => {
  const text = (s: string) => `data ${Buffer.byteLength(s)}\n${s}\n`;
  const now = Math.floor(Date.now() / 1000);
  const tips: Record<string, number> = {};
  return commits.map(({ on, from, merge, by, ago, say, files = {} }, i) => {
    const who = `${people[by]} <${by}@example.com> ${now - Math.round(ago * 3600)} +0000`;
    const parent = tips[on] ?? (from ? tips[from] : undefined);
    const lines = `commit refs/heads/${on}\nmark :${i + 1}\nauthor ${who}\ncommitter ${who}\n${text(say)}${parent ? `from :${parent}\n` : ''}${merge ? `merge :${tips[merge]}\n` : ''}`;
    tips[on] = i + 1;
    return lines + Object.entries(files).map(([file, content]) => `M 100644 inline ${file}\n${text(content)}`).join('') + '\n';
  }).join('');
};
const write = (repo: string, files: Files) => {
  for (const [file, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(repo, file)), { recursive: true });
    fs.writeFileSync(path.join(repo, file), content);
  }
};
const build = async (demo: DemoRepo) => {
  const repo = path.join(folder, 'repos', demo.name);
  const remote = path.join(folder, 'remotes', `${demo.name}.git`);
  for (const dir of [repo, remote]) fs.mkdirSync(dir, { recursive: true });
  await Promise.all([git(repo, 'init', '-q'), git(remote, 'init', '-q', '--bare')]);
  const importing = git(repo, 'fast-import', '--quiet');
  (importing as unknown as { child: { stdin: NodeJS.WritableStream } }).child.stdin.end(history(demo.commits));
  await importing;
  await git(repo, 'remote', 'add', 'origin', remote);
  const pushed = [...new Set(demo.commits.map((c) => c.on))].filter((b) => !demo.localOnly?.includes(b));
  await git(repo, 'push', '-q', '-u', 'origin', ...pushed.map((b) => `${b}~${demo.ahead?.[b] ?? 0}:refs/heads/${b}`));
  for (const b of pushed) await git(repo, 'branch', '-q', `--set-upstream-to=origin/${b}`, b);
  await git(repo, 'remote', 'set-head', 'origin', 'main');
  for (const [b, count] of Object.entries(demo.behind ?? {})) await git(repo, 'update-ref', `refs/heads/${b}`, `refs/heads/${b}~${count}`);
  await git(repo, 'symbolic-ref', 'HEAD', `refs/heads/${demo.current}`);
  await git(repo, 'reset', '-q', '--hard');
  if (demo.stash) { write(repo, demo.stash); await git(repo, 'stash', 'push', '-q', '-u', '-m', 'Try a two-column layout'); }
  if (demo.edits) write(repo, demo.edits);
  return repo;
};

const totals = (discount: string, shipping: string) => `import type { Cart } from './cart';

export const subtotal = (cart: Cart) =>
  cart.lines.reduce((sum, line) => sum + line.price * line.quantity, 0);

export const discount = (cart: Cart) =>
  ${discount};

export const shipping = (cart: Cart) =>
  ${shipping};

export const total = (cart: Cart) =>
  subtotal(cart) - discount(cart) + shipping(cart);
`;
const summary = (rows: string, label: string) => `import { subtotal, shipping, total } from '../cart/totals';
import { money } from '../format';

export const OrderSummary = ({ cart }: Props) => (
  <aside className="order-summary">
    <h2>Your order</h2>
${rows}    <Row label="Total" value={money(total(cart))} strong />
    <Button type="submit">${label}</Button>
  </aside>
);
`;
const plainRows = '    <Row label="Subtotal" value={money(subtotal(cart))} />\n';
const allRows = `${plainRows}    <Row label="Shipping" value={money(shipping(cart))} />\n    {cart.code && <Row label={cart.code} value={money(-discount(cart))} />}\n`;

const storefront: DemoRepo = {
  name: 'storefront', current: 'feature/checkout', protected: ['main', 'release/2.4'],
  commits: [
    { on: 'main', by: 'mina', ago: 340, say: 'Set up the storefront', files: { 'README.md': '# Storefront\n', 'src/cart/totals.ts': totals('0', '4.95') } },
    { on: 'main', by: 'jonas', ago: 316, say: 'Add product pages', files: { 'src/pages/product.tsx': 'export const Product = () => null;\n' } },
    { on: 'main', by: 'robin', ago: 290, say: 'Add the order summary', files: { 'src/checkout/OrderSummary.tsx': summary(plainRows, 'Pay') } },
    { on: 'develop', from: 'main', by: 'priya', ago: 262, say: 'Load product images lazily', files: { 'src/pages/image.tsx': 'export const Image = () => null;\n' } },
    { on: 'release/2.4', from: 'main', by: 'mina', ago: 214, say: 'Prepare release 2.4', files: { 'CHANGELOG.md': '## 2.4\n' } },
    { on: 'feature/gift-cards', from: 'develop', by: 'jonas', ago: 190, say: 'Add gift card codes', files: { 'src/cart/gift-card.ts': 'export const isGiftCard = (code: string) => code.startsWith("GIFT");\n' } },
    { on: 'feature/checkout', from: 'develop', by: 'robin', ago: 167, say: 'Split checkout into steps', files: { 'src/checkout/steps.ts': 'export const steps = ["address", "delivery", "payment"];\n' } },
    { on: 'fix/cart-rounding', from: 'develop', by: 'priya', ago: 143, say: 'Round cart totals once, at the end', files: { 'src/format.ts': 'export const money = (n: number) => n.toFixed(2);\n' } },
    { on: 'feature/gift-cards', by: 'jonas', ago: 121, say: 'Take gift cards off the total', files: { 'src/cart/totals.ts': totals('giftCardValue(cart)', '4.95') } },
    { on: 'develop', merge: 'fix/cart-rounding', by: 'mina', ago: 98, say: "Merge branch 'fix/cart-rounding' into develop", files: { 'src/format.ts': 'export const money = (n: number) => n.toFixed(2);\n' } },
    { on: 'feature/checkout', by: 'robin', ago: 75, say: 'Remember the delivery address', files: { 'src/checkout/address.ts': 'export const saved = () => null;\n' } },
    { on: 'develop', by: 'mina', ago: 51, say: 'Free shipping above 50', files: { 'src/cart/totals.ts': totals('memberDiscount(cart)', 'subtotal(cart) >= 50 ? 0 : 4.95') } },
    { on: 'feature/checkout', by: 'robin', ago: 27, say: 'Validate postcodes per country', files: { 'src/checkout/postcode.ts': 'export const valid = () => true;\n' } },
    { on: 'develop', by: 'priya', ago: 20, say: 'Show stock on product pages', files: { 'src/pages/product.tsx': 'export const Product = () => <Stock />;\n' } },
    { on: 'feature/checkout', by: 'robin', ago: 5, say: 'Show errors beside each field', files: { 'src/checkout/errors.ts': 'export const errors = {};\n' } },
    { on: 'develop', by: 'jonas', ago: 3, say: 'Speed up the product search', files: { 'src/search.ts': 'export const search = () => [];\n' } },
  ],
  ahead: { 'feature/checkout': 2 }, behind: { develop: 2 },
  edits: {
    'src/checkout/OrderSummary.tsx': summary(allRows, 'Place order').replace("{ subtotal, shipping, total }", "{ discount, subtotal, shipping, total }"),
    'src/checkout/steps.ts': 'export const steps = ["address", "delivery", "payment", "review"];\n',
    'src/checkout/Review.tsx': 'export const Review = () => <OrderSummary />;\n',
  },
  stash: { 'src/checkout/layout.css': '.checkout { columns: 2; }\n' },
  sequence: { name: 'Update feature branches', steps: [['develop', 'feature/checkout'], ['develop', 'feature/gift-cards'], ['main', 'release/2.4']] },
};
const api: DemoRepo = {
  name: 'orders-api', current: 'develop', protected: ['main'],
  commits: [
    { on: 'main', by: 'jonas', ago: 330, say: 'Start the orders service', files: { 'README.md': '# Orders API\n', 'src/server.ts': 'listen(8080);\n' } },
    { on: 'main', by: 'priya', ago: 300, say: 'Store orders in Postgres', files: { 'src/db.ts': 'export const db = {};\n' } },
    { on: 'develop', from: 'main', by: 'jonas', ago: 270, say: 'Add paging to the order list', files: { 'src/orders.ts': 'export const list = () => [];\n' } },
    { on: 'feature/refunds', from: 'develop', by: 'robin', ago: 240, say: 'Add the refunds table', files: { 'migrations/012_refunds.sql': 'create table refunds ();\n' } },
    { on: 'develop', by: 'priya', ago: 205, say: 'Log slow queries', files: { 'src/db.ts': 'export const db = { log: true };\n' } },
    { on: 'feature/webhooks', from: 'develop', by: 'mina', ago: 180, say: 'Send a webhook when an order ships', files: { 'src/webhooks.ts': 'export const send = () => {};\n' } },
    { on: 'feature/refunds', by: 'robin', ago: 150, say: 'Refund part of an order', files: { 'src/refunds.ts': 'export const refund = () => {};\n' } },
    { on: 'feature/webhooks', by: 'mina', ago: 118, say: 'Retry failed webhooks', files: { 'src/webhooks.ts': 'export const send = () => {};\nexport const retry = 5;\n' } },
    { on: 'develop', merge: 'feature/webhooks', by: 'jonas', ago: 92, say: "Merge branch 'feature/webhooks' into develop", files: { 'src/webhooks.ts': 'export const send = () => {};\nexport const retry = 5;\n' } },
    { on: 'fix/time-zones', from: 'develop', by: 'priya', ago: 70, say: 'Keep order dates in UTC', files: { 'src/dates.ts': 'export const utc = true;\n' } },
    { on: 'feature/refunds', by: 'robin', ago: 49, say: 'Email the customer about a refund', files: { 'src/mail.ts': 'export const mail = () => {};\n' } },
    { on: 'develop', merge: 'fix/time-zones', by: 'priya', ago: 44, say: "Merge branch 'fix/time-zones' into develop", files: { 'src/dates.ts': 'export const utc = true;\n' } },
    { on: 'develop', by: 'robin', ago: 26, say: 'Return clear errors for bad orders', files: { 'src/errors.ts': 'export const errors = {};\n' } },
    { on: 'feature/refunds', by: 'robin', ago: 21, say: 'Limit refunds to 90 days', files: { 'src/refunds.ts': 'export const refund = () => {};\nexport const days = 90;\n' } },
    { on: 'develop', by: 'robin', ago: 4, say: 'Check stock before confirming', files: { 'src/stock.ts': 'export const inStock = () => true;\n' } },
  ],
  ahead: { develop: 1 }, localOnly: ['feature/refunds'],
  sequence: { name: 'Update feature branches', steps: [['develop', 'feature/refunds']] },
};
const mobile: DemoRepo = {
  name: 'mobile-app', current: 'develop', protected: ['main'],
  commits: [
    { on: 'main', by: 'priya', ago: 320, say: 'Start the mobile app', files: { 'README.md': '# Mobile app\n', 'app/theme.ts': 'export const accent = "#1b62a8";\n' } },
    { on: 'develop', from: 'main', by: 'mina', ago: 250, say: 'Add the orders screen', files: { 'app/orders.tsx': 'export const Orders = () => null;\n' } },
    { on: 'feature/dark-mode', from: 'develop', by: 'robin', ago: 170, say: 'Add dark colours', files: { 'app/theme.ts': 'export const accent = "#7db6ee";\n' } },
    { on: 'feature/push-messages', from: 'develop', by: 'mina', ago: 110, say: 'Ask before sending push messages', files: { 'app/push.ts': 'export const ask = () => {};\n' } },
    { on: 'develop', by: 'priya', ago: 30, say: 'Use the new brand colour', files: { 'app/theme.ts': 'export const accent = "#0f6b6b";\n' } },
    { on: 'feature/dark-mode', by: 'robin', ago: 23, say: 'Follow the phone’s dark mode setting', files: { 'app/scheme.ts': 'export const follow = true;\n' } },
    { on: 'develop', by: 'mina', ago: 6, say: 'Pull to refresh the orders screen', files: { 'app/orders.tsx': 'export const Orders = () => <Refresh />;\n' } },
  ],
  behind: { develop: 1 }, ahead: { 'feature/dark-mode': 1 },
  sequence: { name: 'Update feature branches', steps: [['develop', 'feature/push-messages'], ['develop', 'feature/dark-mode']] },
};
const docs: DemoRepo = {
  name: 'docs-site', current: 'main', behind: { main: 2 },
  commits: [
    { on: 'main', by: 'mina', ago: 200, say: 'Start the help pages', files: { 'index.md': '# Help\n' } },
    { on: 'main', by: 'jonas', ago: 40, say: 'Explain refunds', files: { 'refunds.md': '# Refunds\n' } },
    { on: 'main', by: 'mina', ago: 8, say: 'Add a page about gift cards', files: { 'gift-cards.md': '# Gift cards\n' } },
  ],
};
const deploy: DemoRepo = {
  name: 'deploy-scripts', current: 'main', edits: { 'staging.env': 'REGION=eu-west-1\nREPLICAS=3\n' },
  commits: [
    { on: 'main', by: 'jonas', ago: 280, say: 'Add the staging setup', files: { 'staging.env': 'REGION=eu-west-1\nREPLICAS=2\n', 'deploy.sh': '#!/bin/sh\n' } },
    { on: 'main', by: 'robin', ago: 28, say: 'Wait until every server is healthy', files: { 'deploy.sh': '#!/bin/sh\nwait_healthy\n' } },
  ],
  ahead: { main: 1 },
};

const workspaces: [name: string, repos: DemoRepo[]][] = [['Online shop', [storefront, api, mobile]], ['Internal tools', [docs, deploy]]];
const all = workspaces.flatMap(([, repos]) => repos);
console.log('Making the demo repos');
const paths = await Promise.all(all.map(build));
fs.mkdirSync(env.GIT_BOARD_DATA!, { recursive: true });
fs.writeFileSync(path.join(env.GIT_BOARD_DATA!, 'settings.json'), JSON.stringify({
  workspaces: workspaces.map(([name, repos], i) => ({ id: `ws-${i}`, name, repoIds: repos.map((r) => r.name) })),
  repos: Object.fromEntries(all.map((r, i) => [r.name, {
    path: paths[i], name: r.name, remote: 'origin', protected: r.protected ?? [],
    sequences: r.sequence ? [{ name: r.sequence.name, steps: r.sequence.steps.map(([from, into]) => ({ from: `refs/heads/${from}`, into: `refs/heads/${into}` })) }] : [],
  }])),
  prefs: { autoFetch: false, tray: false, theme: 'light' },
}));

const program = options.app ? path.resolve(options.app) : createRequire(import.meta.url)('electron') as unknown as string;
const app = spawn(program, [...(options.app ? [] : [root]), ...(options.shots ? ['--remote-debugging-port=0'] : []),
  ...(process.platform === 'linux' && process.env.CI ? ['--no-sandbox'] : [])], { env, stdio: ['ignore', 'inherit', options.shots ? 'ignore' : 'inherit'] });
const closed = new Promise<number | null>((resolve, reject) => { app.once('error', reject); app.once('exit', resolve); });
if (!options.shots) {
  await closed;
  process.exit(0);
}

/** Talks to the window the way developer tools do. */
const connect = async () => {
  const file = path.join(env.GIT_BOARD_DATA!, 'DevToolsActivePort');
  for (let tries = 0; tries < 300; tries++) {
    try {
      const port = fs.readFileSync(file, 'utf8').split('\n')[0];
      const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json() as { type: string; webSocketDebuggerUrl: string }[];
      const page = targets.find((t) => t.type === 'page');
      if (page) { const socket = new WebSocket(page.webSocketDebuggerUrl); await new Promise((ok, no) => { socket.onopen = ok; socket.onerror = no; }); return socket; }
    } catch { /* still starting */ }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error('The window did not open within a minute.');
};
const shots = path.resolve(options.shots);
fs.mkdirSync(shots, { recursive: true });
let failure: unknown;
try {
  const socket = await connect();
  let last = 0;
  const waiting = new Map<number, (message: { result?: any; error?: { message: string } }) => void>();
  socket.onmessage = (e) => { const m = JSON.parse(String(e.data)); waiting.get(m.id)?.(m); waiting.delete(m.id); };
  const send = async (method: string, params = {}) => {
    const id = ++last;
    const m = await new Promise<{ result?: any; error?: { message: string } }>((resolve) => { waiting.set(id, resolve); socket.send(JSON.stringify({ id, method, params })); });
    if (m.error) throw new Error(`${method}: ${m.error.message}`);
    return m.result;
  };
  const page = async (code: string) => {
    const { result, exceptionDetails } = await send('Runtime.evaluate', { expression: code, awaitPromise: true, returnByValue: true });
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    return result.value;
  };
  const until = async (code: string) => {
    for (let tries = 0; tries < 300; tries++) { if (await page(code)) return; await new Promise((r) => setTimeout(r, 100)); }
    throw new Error(`Waited 30 seconds for ${code}`);
  };
  const click = async (selector: string) => { await until(`!!document.querySelector(${JSON.stringify(selector)})`); await page(`document.querySelector(${JSON.stringify(selector)}).click()`); };
  const inRepo = (repo: string, key: string) => `[data-repo="${repo}"] [data-key="${key}"]`;
  const size = (width: number, height: number) => send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 2, mobile: false });
  const look = async (theme: 'light' | 'dark') => { await page(`board.call('setPrefs', { prefs: { theme: '${theme}' } })`); await until(`matchMedia('(prefers-color-scheme: dark)').matches === ${theme === 'dark'}`); };
  const shoot = async (name: string) => {
    await page(`document.activeElement?.blur(); document.fonts.ready.then(() => new Promise((r) => setTimeout(r, 400)))`);
    const { data } = await send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(shots, `${name}.png`), Buffer.from(data, 'base64'));
    console.log(`Saved ${name}.png`);
  };

  await size(1440, 860);
  await until(`document.querySelectorAll('[data-key="tab-merge"]').length === 3`);
  await click(inRepo('storefront', 'file-src/checkout/OrderSummary.tsx'));
  await click(inRepo('orders-api', 'tab-history'));
  await click(inRepo('mobile-app', 'tab-merge'));
  await until(`/theme\\.ts/.test(document.querySelector('[data-repo="mobile-app"]').textContent)`); // the expected conflict
  await until(`!!document.querySelector('[data-repo="orders-api"] .commit-row')`);
  await shoot('board');
  await look('dark');
  await shoot('board-dark');
  await look('light');

  await click('[data-key="today"]');
  await size(1100, 760);
  await until(`document.querySelectorAll('[data-today]').length === 5`);
  await shoot('today');
  await click('[data-key="today"]');
} catch (e) { failure = e; }
app.kill();
await closed;
if (failure) {
  console.error(failure);
  if (process.env.CI) console.log(`::error::${String(failure).replaceAll('%', '%25').replaceAll('\n', '%0A')}`);
  process.exit(1);
}
process.exit(0);
