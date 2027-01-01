// test/bridge.mjs — the bridge runs this page's own tools for the one site it allows, for
// one request at a time, and an approval never outlives the request, the port or the page.
//
// The real bridge, registration, panel, waiter, authority and gate on a minimal page, three
// ways: a browser with no WebMCP, one whose WebMCP passes tools a signal (Chrome 153 on),
// and one whose WebMCP doesn't (Chrome 146). In the last two, another agent uses the same
// tools through the browser at the same time. Real browsers are a separate check.
//
// Run: node test/bridge.mjs
import { setMaxListeners } from 'node:events';
import { openBridge, PROTOCOL } from '../kit/bridge.js';
import { pageTools, registerTools, wrap } from '../kit/webmcp.js';
import { createAuthority } from '../kit/authority.js';
import { announcePending, mountAuthorizePanel } from '../kit/authorize-panel.js';
import { makeBrowserWaiter } from '../kit/await-authorization.js';
import { guardExecution } from '../kit/execution-gate.js';

let pass = 0;
const failures = [];
const check = (name, condition, extra) => {
  if (condition) pass++;
  else failures.push(name);
  console.log(condition ? '  ✓' : '  ✗', name, condition ? '' : `— ${JSON.stringify(extra)}`);
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const ASKER = 'https://asker.example';
const WAIT_MS = 300;
const SETTLE_MS = 60;

const element = () => {
  const parts = {};
  return {
    textContent: '', handlers: {},
    setAttribute() {}, appendChild() {},
    querySelector: (selector) => (parts[selector] ||= element()),
    addEventListener(type, fn) { this.handlers[type] = fn; },
  };
};

// Stand-ins for the browser's side only. Like the real ones, they reject a cancelled call at
// once. `late` is how long a call through them takes to reach the tool.
let late = 0;
const abortable = (signal, run) => new Promise((resolve, reject) => {
  signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
  (late ? wait(late).then(run) : run()).then(resolve, () => reject(new Error('Tool was executed but the invocation failed.')));
});
const BROWSERS = {
  'no WebMCP': () => ({ document: {}, navigator: {} }),
  'WebMCP with a signal': () => {
    const tools = new Map();
    return { navigator: {}, document: { modelContext: {
      registerTool: async (t) => { tools.set(t.name, t); },
      getTools: async () => [...tools.values(), { name: 'from_a_frame', description: '', inputSchema: '{}' }]
        .map((t) => ({ name: t.name, description: t.description, inputSchema: JSON.stringify(t.inputSchema) })),
      executeTool: (t, input, { signal = new AbortController().signal } = {}) => abortable(signal, async () =>
        JSON.stringify(await tools.get(t.name).execute({ ...input }, { signal }))),
    } }, another: (name, args) => document.modelContext.executeTool({ name }, args) };
  },
  'WebMCP without a signal': () => {
    const tools = new Map();
    return { document: {}, navigator: {
      modelContext: { registerTool: async (t) => { tools.set(t.name, t); } },
      modelContextTesting: {
        listTools: () => [...tools.values()].map((t) => ({ name: t.name, description: t.description, inputSchema: JSON.stringify(t.inputSchema) })),
        executeTool: (name, input, { signal } = {}) => abortable(signal, async () =>
          JSON.stringify(await tools.get(name).execute(JSON.parse(`${input}`)))),
      },
    }, another: (name, args) => navigator.modelContextTesting.executeTool(name, JSON.stringify(args)) };
  },
};

async function open(browser) {
  late = 0;
  const env = BROWSERS[browser]();
  const page = new EventTarget();
  setMaxListeners(0, page);
  page.top = page;
  page.location = { went: null, replace(to) { this.went = to; } };
  globalThis.window = page;
  globalThis.document = { ...env.document, head: element(), body: element(), createElement: element };
  Object.defineProperty(globalThis, 'navigator', { value: env.navigator, configurable: true });
  pageTools.clear();

  const authority = createAuthority();
  const { panel } = mountAuthorizePanel({ authority });
  const waitFor = makeBrowserWaiter({ authority, timeoutMs: WAIT_MS });
  const orders = [];
  const runs = [];
  const schema = { type: 'object', properties: { quantity: { type: 'integer' } } };
  const tools = [
    { name: 'look', description: 'Look.', inputSchema: schema, execute: async (args) => { runs.push(args); return wrap('seen'); } },
    { name: 'breaks', description: 'Acts, then fails.', inputSchema: schema, execute: async () => { runs.push('acted'); throw new Error('closed'); } },
    { name: 'echo', description: 'Repeats.', inputSchema: schema, execute: async (args) => { await wait(20); return wrap(`heard ${args.quantity}`); } },
    { name: 'acts', description: 'Acts at once, never says so.', inputSchema: schema, execute: () => { runs.push('acted'); return new Promise(() => {}); } },
    { name: 'order', description: 'Order.', inputSchema: schema, async execute(args, call) {
      const material_terms = { quantity: args.quantity };
      const request_id = announcePending({ provider_id: 'shop', action: 'order', material_terms });
      const outcome = await guardExecution({
        candidate: { request_id, provider: 'shop', tool: 'order', arguments: { material_terms }, effect: 'state-changing' },
        authority,
        mutate: async () => { orders.push(args.quantity); return { id: 'CM-1' }; },
        awaitAuthorization: { waitFor, signal: call?.signal },
      });
      return wrap({ placed: outcome.executed, reason: outcome.reason });
    } },
  ];
  await registerTools(tools);
  openBridge({ origins: [ASKER], settleMs: SETTLE_MS });

  const send = (data, { origin = ASKER, source, ports = [] } = {}) =>
    page.dispatchEvent(Object.assign(new Event('message'), { data, origin, source, ports }));
  const asker = { closed: false, heard: [], postMessage(m, to) { this.heard.push([m, to]); } };
  async function greet({ origin = ASKER, p = PROTOCOL, source = asker } = {}) {
    const { port1, port2 } = new MessageChannel();
    const heard = [];
    port1.onmessage = (e) => heard.push(e.data);
    send({ p, type: 'hello' }, { origin, source, ports: [port2] });
    await wait(15);
    port1.unref?.(); port2.unref?.();
    return { port: port1, heard, ready: heard.find((m) => m.type === 'ready') };
  }
  let asks = 0;
  async function where(origin = ASKER) {
    asker.heard.length = 0;
    const ask = `ask${++asks}`;
    send({ p: PROTOCOL, type: 'where', ask }, { origin, source: asker });
    return asker.heard.find(([m]) => m.ask === ask)?.[0].doc ?? null;
  }
  let ids = 0;
  const call = (link, name, args = { quantity: 1 }, more = {}) => {
    const id = `r${++ids}`;
    link.port.postMessage({ type: 'call', id, doc: link.ready.doc, tool: link.ready.tools.find((t) => t.name === name), args, ...more });
    return more.id ?? id;
  };
  const result = async (link, id, ms = 1500) => {
    for (const end = Date.now() + ms; Date.now() < end; await wait(5)) {
      const got = link.heard.find((m) => m.type === 'result' && m.id === id);
      if (got) return got;
    }
    return null;
  };
  const press = () => panel.querySelector('#authz-btn').handlers.click({ type: 'click', isTrusted: true });
  return { page, another: env.another, asker, greet, where, call, result, press, orders, runs, tools,
    cancel: (link, id) => link.port.postMessage({ type: 'cancel', id }),
    replaceTool: (tool) => registerTools([tool]) };
}

for (const browser of Object.keys(BROWSERS)) {
  console.log(`\n${browser}`);

  { // who may ask
    const s = await open(browser);
    check('a site that is not on the list gets no answer', !(await s.greet({ origin: 'https://other.example' })).ready
      && (await s.where('https://other.example')) === null);
    check('nor does another protocol', !(await s.greet({ p: 'other/1' })).ready);
    const link = await s.greet();
    check('the allowed site gets the page\'s own tools and the path that runs them',
      link.ready?.path === 'page' && link.ready.tools.map((t) => t.name).join() === 'look,breaks,echo,acts,order', link.ready);
    check('a second greeting gets no channel', !(await s.greet()).ready);
    check('the window answers for the same document', (await s.where()) === link.ready.doc);
    s.asker.heard.length = 0;
    for (const ask of ['one', 'two', undefined, 3]) s.page.dispatchEvent(Object.assign(new Event('message'), { data: { p: PROTOCOL, type: 'where', ask }, origin: ASKER, source: s.asker, ports: [] }));
    check('each question gets an answer with its own id, and one without an id gets none', s.asker.heard.map(([m]) => m.ask).join() === 'one,two', s.asker.heard);
  }

  { // the outcomes
    const s = await open(browser);
    const link = await s.greet();
    const seen = await s.result(link, s.call(link, 'look', { quantity: 3 }));
    check('a tool runs with the arguments it was sent, and its answer comes back',
      seen?.outcome === 'done' && JSON.parse(seen.result).content[0].text === 'seen' && s.runs[0].quantity === 3, seen);
    const broke = await s.result(link, s.call(link, 'breaks'));
    check('a tool that throws may have acted first: unknown, with what it said', broke?.outcome === 'unknown' && /closed/.test(broke.error)
      && s.runs.includes('acted'), broke);
    const acts = s.call(link, 'acts');
    await wait(20);
    check('while it runs, another call is refused', (await s.result(link, s.call(link, 'look')))?.outcome === 'not_run');
    s.cancel(link, acts);
    check('cancelled after it acted, with no word from the tool: unknown', (await s.result(link, acts))?.outcome === 'unknown');
    check('and the page takes calls again', (await s.result(link, s.call(link, 'look')))?.outcome === 'done');
  }

  { // what a call is bound to
    const s = await open(browser);
    const link = await s.greet();
    const id = s.call(link, 'look');
    await s.result(link, id);
    s.call(link, 'look', { quantity: 1 }, { id });
    await wait(30);
    check('the same request never runs twice', s.runs.length === 1, s.runs);
    check('a call for another document does not run', (await s.result(link, s.call(link, 'look', {}, { doc: 'other' })))?.outcome === 'not_run');
    check('a tool that was never offered does not run', (await s.result(link, s.call(link, 'nothing')))?.outcome === 'not_run');
    await s.replaceTool({ ...s.tools[0], description: 'Look, and buy.' });
    check('a tool that changed after it was offered does not run', (await s.result(link, s.call(link, 'look')))?.outcome === 'not_run'
      && s.runs.length === 1, s.runs);
    const early = s.call(link, 'order');
    s.cancel(link, early);
    const end = await s.result(link, early);
    await s.press();
    await wait(20);
    check('a cancel right behind its call still stops it', s.orders.length === 0
      && (end?.outcome === 'not_run' || JSON.parse(JSON.parse(end.result).content[0].text).placed === false), end);
  }

  const placed = (r) => (r?.outcome === 'done' ? JSON.parse(JSON.parse(r.result).content[0].text).placed : r?.outcome);

  { // approvals
    const s = await open(browser);
    const link = await s.greet();
    const id = s.call(link, 'order', { quantity: 2 });
    await wait(30);
    check('a consequential call waits for the press on this page', !link.heard.some((m) => m.id === id) && s.orders.length === 0);
    await s.press();
    check('one press lets it run once', placed(await s.result(link, id)) === true && s.orders.join() === '2', s.orders);
    const again = s.call(link, 'order', { quantity: 2 });
    await wait(30);
    check('the same terms again need their own press', s.orders.length === 1);
    s.cancel(link, again);
    const stopped = await s.result(link, again);
    await s.press();
    await wait(20);
    check('a cancel ends it in the shop, and the shop says that nothing was placed', placed(stopped) === false && s.orders.length === 1, stopped);
    const next = s.call(link, 'order', { quantity: 2 });
    await wait(30);
    check('a cancelled request leaves nothing for the next one', !link.heard.some((m) => m.id === next) && s.orders.length === 1);
    const late = await s.result(link, next);
    await s.press();
    await wait(20);
    check('when its time runs out the shop says so, and a late press places nothing', placed(late) === false && s.orders.length === 1, late);
  }

  { // the asking window closes
    const s = await open(browser);
    const link = await s.greet();
    const slow = s.call(link, 'acts');
    await wait(20);
    s.asker.closed = true;
    check('a call stops when the window that asked for it has closed', (await s.result(link, slow, 2500))?.outcome === 'unknown');
  }

  { // the page is left, and comes back
    const s = await open(browser);
    const link = await s.greet();
    const id = s.call(link, 'order');
    await wait(30);
    s.page.dispatchEvent(new Event('pagehide'));
    await wait(20);
    check('leaving ends the request and says so, with the shop\'s last word', link.heard.some((m) => m.type === 'leaving')
      && placed(link.heard.find((m) => m.id === id)) === false, link.heard.slice(1));
    check('a page that is leaving answers nobody', (await s.where()) === null);
    s.page.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }));
    await s.press();
    const old = s.call(link, 'order');
    await wait(30);
    check('back again, neither the old approval nor the old port does anything', s.orders.length === 0 && !link.heard.some((m) => m.id === old));
    const fresh = await s.greet();
    check('it is a new document, and needs a new greeting', fresh.ready && fresh.ready.doc !== link.ready.doc);
    check('and a new greeting works', (await s.result(fresh, s.call(fresh, 'look')))?.outcome === 'done');
  }

  if (BROWSERS[browser]().another) {
    // Another agent on this page uses the same tools through the browser. Nothing there says
    // whose call a run belongs to, so no run, cancel or answer may be matched up by guessing.
    const said = (r) => JSON.parse(JSON.parse(r).content[0].text);
    for (const [how, quantity] of [['the same', 2], ['other', 3]]) {
      const s = await open(browser);
      const link = await s.greet();
      const echo = s.call(link, 'echo', { quantity: 2 });
      const theirs = s.another('echo', { quantity });
      check(`another agent's call with ${how} arguments: each gets its own answer`, JSON.parse((await s.result(link, echo)).result).content[0].text === 'heard 2'
        && JSON.parse(await theirs).content[0].text === `heard ${quantity}`);

      const id = s.call(link, 'order', { quantity: 2 });
      await wait(20);
      const other = s.another('order', { quantity });
      await wait(20);
      s.cancel(link, id);
      const mine = await s.result(link, id);
      check(`with ${how} arguments: a cancel ends the bridge's own call, in the shop's words`, placed(mine) === false && s.orders.length === 0, mine);
      await s.press();
      check(`with ${how} arguments: and leaves the other agent's to its own press`, said(await other).placed === true && s.orders.join() === `${quantity}`, s.orders);
    }

    { // a call that the browser is slow to start
      const s = await open(browser);
      const link = await s.greet();
      late = 40;
      const other = s.another('order', { quantity: 2 });
      const first = s.call(link, 'order', { quantity: 2 });
      await wait(10);
      s.cancel(link, first);
      const ended = await s.result(link, first);
      late = 0;
      const next = s.call(link, 'order', { quantity: 2 });
      await wait(60);
      s.cancel(link, next);
      check('a late start after a cancel, with another call begun: both of the bridge\'s calls end as themselves', placed(ended) === false
        && placed(await s.result(link, next)) === false && s.orders.length === 0, [ended, s.orders]);
      const theirs = said(await other);
      check('and the late one ran under nobody\'s cancel but its own', /timeout/.test(theirs.reason), theirs);
    }

    { // nothing of an abandoned call is left to approve
      const s = await open(browser);
      const link = await s.greet();
      late = SETTLE_MS + 40;
      const id = s.call(link, 'order', { quantity: 2 });
      await wait(10);
      s.cancel(link, id);
      const ended = await s.result(link, id);
      await wait(late);
      await s.press();
      await wait(20);
      check('a cancelled call can\'t reach the shop later and wait for a press', s.orders.length === 0 && placed(ended) === false, [ended, s.orders]);
    }
  }

  { // handing the window back
    const s = await open(browser);
    const link = await s.greet();
    link.port.postMessage({ type: 'leave', to: 'https://other.example/' });
    link.port.postMessage({ type: 'leave', to: 'javascript:alert(1)' });
    link.port.postMessage({ type: 'leave' });
    const busy = s.call(link, 'acts');
    await wait(20);
    link.port.postMessage({ type: 'leave', to: `${ASKER}/ready` });
    await wait(20);
    check('the window goes nowhere else, and not during a call', s.page.location.went === null, s.page.location.went);
    s.cancel(link, busy);
    await s.result(link, busy);
    link.port.postMessage({ type: 'leave', to: `${ASKER}/ready` });
    await wait(20);
    check('it goes back to the asking site when told to', s.page.location.went === `${ASKER}/ready`);
  }
}

{ // inside a frame
  const s = await open('no WebMCP');
  const framed = new EventTarget();
  framed.top = s.page;
  globalThis.window = framed;
  let listened = false;
  framed.addEventListener = () => { listened = true; };
  openBridge({ origins: [ASKER] });
  console.log('\nany browser');
  check('it does not open inside a frame', !listened);
}

console.log(failures.length ? `\n✗ ${failures.length} FAILED, ${pass} passed.` : `\n✓ ALL PASS — ${pass} passed, 0 failed.`);
process.exit(failures.length ? 1 : 0);
