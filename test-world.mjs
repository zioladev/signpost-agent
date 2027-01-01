// What test-visit.mjs, test-agent.mjs and test-agent-panel.mjs share: a stand-in browser with two windows, exact-origin
// messages, and the rule that a page can move another window only while that window shows its own
// origin. The shops in it run the real bridge.js. Real browsers are a separate check.
import { setMaxListeners } from 'node:events';
import { openBridge } from './reference-providers/kit/bridge.js';
import { pageTools, registerTools, wrap } from './reference-providers/kit/webmcp.js';

let pass = 0;
const failures = [];
export const check = (name, condition, extra) => {
  if (condition) pass++;
  else failures.push(name);
  console.log(condition ? '  ✓' : '  ✗', name, condition ? '' : `— ${JSON.stringify(extra)}`);
};
export const wait = (ms) => new Promise((r) => setTimeout(r, ms));
export const HOME = 'https://signpost.example';
export const SHOP = 'https://shop.example';
export const NEXT = 'https://next.example';
export const TIMES = { greet: 5, arrive: 150, handBack: 100, ask: 40, look: 5, watch: 20, silent: 150, lastWord: 40, cancelled: 120, closing: 30 };
export const PRESS = { isTrusted: true, type: 'click' };
export const text = (record) => JSON.parse(record.result).content[0].text;
export const until = async (test, ms = 1000) => { for (const end = Date.now() + ms; !test() && Date.now() < end;) await wait(5); return !!test(); };

// A shop's page with the real bridge. `runs` counts what its tools really did.
export function shop(runs, more = {}) {
  return async (page) => {
    globalThis.window = page.window;
    globalThis.document = {};
    pageTools.clear();
    const inputSchema = { type: 'object' };
    await registerTools([
      { name: 'look', description: 'Look.', inputSchema, execute: async (args) => { runs.push(['look', args]); return wrap('seen'); } },
      { name: 'order', description: 'Order.', inputSchema, execute: (args, { signal }) => new Promise((resolve) => {
        runs.waiting = () => { runs.push(['order', args]); resolve(wrap('placed')); };
        signal.addEventListener('abort', () => resolve(wrap('nothing was placed')));
      }) },
      { name: 'breaks', description: 'Acts, then fails.', inputSchema, execute: async () => { runs.push(['breaks']); throw new Error('closed'); } },
      { name: 'acts', description: 'Acts, and never says so.', inputSchema, execute: () => { runs.push(['acts']); return new Promise(() => {}); } },
      ...(more.tools ?? []),
    ]);
    openBridge({ origins: more.origins ?? [HOME], settleMs: more.settleMs ?? 30 });
  };
}

export function browser(sites) {
  const self = new EventTarget();
  setMaxListeners(0, self);
  const popups = [];
  let blocked = false;
  Object.assign(self, {
    location: { href: `${HOME}/` },
    history: { length: 1, state: null, pushState() { this.length += 1; } },
    open() {
      if (blocked) return null;
      let page = { origin: HOME, href: 'about:blank' };
      const win = {
        closed: false,
        opener: self,
        close() { win.closed = true; },
        location: {
          get href() { if (page.origin !== HOME) throw new Error('SecurityError'); return page.href; },
          replace(url) { if (page.origin !== HOME) throw new Error('SecurityError'); win.show(url); },
        },
        postMessage(data, origin, ports = []) {
          const to = page;
          setTimeout(() => {
            if (page !== to || to.origin !== origin || !to.window) return;
            to.window.dispatchEvent(Object.assign(new Event('message'), { data, origin: HOME, ports, source: {
              get closed() { return false; },
              postMessage: (m, target) => { if (target === HOME) win.say(m, to.origin); },
            } }));
          });
        },
        // From here on, for the test only.
        say(data, origin, source = win) { setTimeout(() => self.dispatchEvent(Object.assign(new Event('message'), { data, origin, source }))); },
        page: () => page,
        show(url, build = sites[new URL(url).origin]) { // any page can go anywhere, by itself
          page.window?.dispatchEvent(new Event('pagehide'));
          const mine = page = { origin: new URL(url).origin, href: url, window: null };
          setTimeout(async () => {
            if (page !== mine || !build) return;
            mine.window = Object.assign(new EventTarget(), { location: { replace: (to) => win.show(to) } });
            setMaxListeners(0, mine.window);
            mine.window.top = mine.window;
            await build(mine);
          }, 5);
        },
      };
      popups.push(win);
      return win;
    },
  });
  return { self, popups, block: (yes) => { blocked = yes; } };
}

// A stand-in for the few parts of a page that Signpost writes to.
export function place() {
  // Nothing has a size here. A test that needs one sets it.
  const view = { innerHeight: 800, moves: [], scrollBy(to) { view.moves.push(to.top); }, matchMedia: () => ({ matches: false }) };
  const make = (tag) => {
    const el = {
      tag, textContent: '', children: [], listeners: {}, attributes: {}, dataset: {}, hidden: false, focused: 0,
      scrollTop: 0, scrollHeight: 0, clientHeight: 0, offsetTop: 0, box: { top: 16, bottom: 0 }, getBoundingClientRect: () => el.box,
      setAttribute(k, v) { el.attributes[k] = v; },
      addEventListener(type, fn) { el.listeners[type] = fn; },
      append(...more) { for (const m of more) m.parent = el; el.children.push(...more); },
      replaceChildren(...more) { el.children = []; el.append(...more); },
      replaceWith(other) { other.parent = el.parent; el.parent.children.splice(el.parent.children.indexOf(el), 1, other); },
      focus() { el.focused += 1; },
      get ownerDocument() { return { createElement: make, defaultView: view }; },
      all: () => [el, ...el.children.flatMap((c) => c.all())],
      words: () => (el.hidden ? '' : [el.textContent, ...el.children.map((c) => c.words())].filter(Boolean).join(' ')),
      button: (label) => el.all().find((n) => n.tag === 'button' && n.textContent === label),
    };
    return el;
  };
  return make('div');
}

export function finish() {
  console.log(failures.length ? `\n✗ ${failures.length} FAILED, ${pass} passed.` : `\n✓ ALL PASS — ${pass} passed, 0 failed.`);
  process.exit(failures.length ? 1 : 0);
}
