// test/one-request.mjs — one authorization serves the one invocation it was given for,
// and the panel closes its request when that invocation stops waiting.
//
// The real panel, waiter, authority and gate, wired as the consequential providers wire
// them, on a minimal page. Browser trust semantics are covered by smoke-browser.mjs.
//
// Run: node test/one-request.mjs
import { setMaxListeners } from 'node:events';
import { createAuthority } from '../kit/authority.js';
import { announcePending, mountAuthorizePanel } from '../kit/authorize-panel.js';
import { makeBrowserWaiter } from '../kit/await-authorization.js';
import { guardExecution } from '../kit/execution-gate.js';

let pass = 0;
const failures = [];
const check = (name, condition, extra) => {
  if (condition) pass++;
  else failures.push(name);
  console.log(condition ? '  ✓' : '  ✗', name, condition ? '' : `— ${extra}`);
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// Just enough of a page for the panel.
const element = () => {
  const parts = {};
  return {
    hidden: false, disabled: false, textContent: '', handlers: {},
    setAttribute() {}, appendChild() {},
    querySelector: (selector) => (parts[selector] ||= element()),
    addEventListener(type, fn) { this.handlers[type] = fn; },
  };
};
globalThis.window = new EventTarget();
setMaxListeners(0, window); // one page here holds many shops
globalThis.document = { head: element(), body: element(), createElement: element };

const WAIT_MS = 60;
function shop() {
  const authority = createAuthority();
  const { panel } = mountAuthorizePanel({ authority });
  const waitFor = makeBrowserWaiter({ authority, timeoutMs: WAIT_MS });
  const orders = [];
  let asked;
  window.addEventListener('execution:authorize-pending', (e) => { asked = e.detail; });
  return {
    get asked() { return asked; },
    authority,
    orders,
    button: panel.querySelector('#authz-btn'),
    status: panel.querySelector('#authz-status'),
    press: () => panel.querySelector('#authz-btn').handlers.click({ type: 'click', isTrusted: true }),
    order(quantity = 1, signal) {
      const material_terms = { item: 'house_blend', quantity };
      const request_id = announcePending({ provider_id: 'shop', action: 'order_item', material_terms });
      return guardExecution({
        candidate: { request_id, provider: 'shop', tool: 'order_item', arguments: { material_terms }, effect: 'state-changing' },
        authority,
        mutate: async () => { orders.push(quantity); return { id: 'CM-' + orders.length }; },
        awaitAuthorization: { waitFor, signal },
      });
    },
  };
}

console.log('One authorization, one invocation\n=================================');

{
  const s = shop();
  const call = s.order();
  await wait(10);
  await s.press();
  check('a press while the invocation waits lets it run once', (await call).executed && s.orders.length === 1, s.orders);
  const again = await s.order();
  check('the next invocation with the same terms needs its own press', !again.executed && s.orders.length === 1, again.disposition);
}
{
  const s = shop();
  const first = await s.order();
  check('with no press the invocation ends', first.reason === 'authorization_timeout', first.reason);
  check('and the panel closes its request', s.button.disabled && /has ended\. Nothing went through\./.test(s.status.textContent), s.status.textContent);
  await s.press();
  check('a press after that authorizes nothing', s.authority.pending('shop', 'order_item') === null, 'a record was left behind');
  const again = await s.order();
  check('so the same request later does not run by itself', !again.executed && s.orders.length === 0, again.disposition);
}
{
  const s = shop();
  const call = s.order();
  await wait(10);
  // The wait ends while the hash of the terms is still being made.
  const pressed = s.press();
  window.dispatchEvent(Object.assign(new Event('execution:authorize-cancel'), { detail: s.asked }));
  await pressed;
  check('a press that lands as the wait ends authorizes nothing that can run', !(await call).executed && s.orders.length === 0, s.orders);
  check('and the panel still says that the request has ended', /has ended/.test(s.status.textContent) && s.button.disabled, s.status.textContent);
  const again = await s.order();
  check('nor does it serve the next invocation', !again.executed && s.orders.length === 0, s.orders);
}
{
  const s = shop();
  for (const [what, abandon] of Object.entries({
    'the agent cancels the invocation': (c) => c.abort(),
    'the page is left': () => window.dispatchEvent(new Event('pagehide')),
  })) {
    const c = new AbortController();
    const call = s.order(1, c.signal);
    await wait(10);
    abandon(c);
    check(`when ${what}, it ends and its panel closes`, (await call).reason === 'authorization_cancelled' && s.button.disabled, s.status.textContent);
    await s.press();
    const again = await s.order();
    check('and a press after that orders nothing, now or on the same request later', !again.executed && s.orders.length === 0, s.orders);
  }
}
for (const [what, abandon] of Object.entries({
  'a cancel': (c) => c.abort(),
  'leaving the page': () => window.dispatchEvent(new Event('pagehide')),
})) {
  const s = shop();
  const c = new AbortController();
  const call = s.order(1, c.signal);
  await wait(10);
  // The press counted, and the invocation is about to use it.
  window.addEventListener('execution:authorized', () => abandon(c), { once: true });
  await s.press();
  check(`${what} right after the press still stops the order`, !(await call).executed && s.orders.length === 0, s.orders);
  await s.order();
  check('and that press serves nothing later', s.orders.length === 0, s.orders);
}
{
  // A sleeping computer or a throttled tab can fire the timer late. The clock still decides.
  const s = shop();
  const call = s.order();
  await wait(10);
  const real = Date.now;
  Date.now = () => real() + WAIT_MS + 1;
  await s.press();
  Date.now = real;
  check('a press after the time ran out orders nothing, even if the timer is late', !(await call).executed && s.orders.length === 0, s.orders);
}
{
  const s = shop();
  const terms = { item: 'house_blend', quantity: 1 };
  const candidate = { request_id: 'r1', provider: 'shop', tool: 'order_item', arguments: { material_terms: terms } };
  const grant = () => s.authority.authorize({ provider_id: 'shop', action: 'order_item', material_terms: terms, request_id: 'r1' });
  await grant();
  check('the authority ends an unused authorization itself', s.authority.end('r1') === true && (await s.authority.claim(candidate)).disposition !== 'allow', 'it was allowed');
  check('and gives an ended request no new one', (await grant()) === null && (await s.authority.claim(candidate)).disposition !== 'allow', 'it was allowed');
  const other = shop();
  await other.authority.authorize({ provider_id: 'shop', action: 'order_item', material_terms: terms, request_id: 'r2' });
  await other.authority.claim({ ...candidate, request_id: 'r2' });
  check('ending a request that was used changes nothing', other.authority.end('r2') === false, 'it said it ended it');
  await other.authority.authorize({ provider_id: 'shop', action: 'order_item', material_terms: terms, request_id: 'r3' });
  check('a page that replaces this one starts with no authorization', (await createAuthority().claim({ ...candidate, request_id: 'r3' })).disposition === 'indeterminate', 'it was allowed');
}
{
  // The authority on its own, whatever the panel allows. A used request is used for good.
  const terms = { item: 'house_blend', quantity: 1 };
  const candidate = { request_id: 'r1', provider: 'shop', tool: 'order_item', arguments: { material_terms: terms } };
  const grant = (a, request_id = 'r1') => a.authorize({ provider_id: 'shop', action: 'order_item', material_terms: terms, request_id });
  const claim = async (a) => (await a.claim(candidate)).disposition;
  const allowed = (all) => all.filter((d) => d === 'allow').length;

  const again = createAuthority();
  await grant(again);
  const first = await claim(again);
  check('a used request gets no other authorization', first === 'allow' && (await grant(again)) === null, first);
  check('and no second claim', (await claim(again)) === 'indeterminate' && (await again.evaluate(candidate)) === 'indeterminate', 'it was allowed');

  const store = new Map();
  const written = createAuthority({ store });
  const record = { ...await grant(written) };
  await claim(written);
  store.set('shop::order_item', { ...record });
  check('not even when an unused record for it is put back', (await claim(written)) !== 'allow' && (await written.evaluate(candidate)) !== 'allow', 'it was allowed');
  await grant(written, 'r2');
  store.set('shop::order_item', { ...record });
  check('or when another request had its turn in between', (await claim(written)) !== 'allow', 'it was allowed');

  const both = createAuthority();
  await Promise.all([grant(both), grant(both)]);
  const claims = await Promise.all([claim(both), claim(both)]);
  claims.push(await claim(both));
  check('two grants at once for one request allow one claim', allowed(claims) === 1, claims);

  // Every order in which a second grant can overlap the first grant and its claim.
  let worst = 0;
  for (let ticks = 0; ticks < 12; ticks++) {
    const a = createAuthority();
    await grant(a);
    const using = claim(a);
    const late = (async () => { for (let i = 0; i < ticks; i++) await null; return grant(a); })();
    const got = [await using, await (late.then(() => claim(a))), await claim(a)];
    worst = Math.max(worst, allowed(got));
  }
  check('a grant that overlaps the claim never allows a second one', worst === 1, worst);

  // The same, with the second grant's hash held until the claim is done.
  const { subtle } = crypto;
  const digest = subtle.digest;
  let hold = null;
  subtle.digest = async (...args) => { const wait = hold; hold = null; await wait; return digest.apply(subtle, args); };
  const slow = createAuthority();
  await grant(slow);
  let release;
  hold = new Promise((resolve) => { release = resolve; });
  const held = grant(slow);
  const used = await claim(slow);
  release();
  const lateGrant = await held;
  delete subtle.digest;
  check('nor does a grant that began before the claim and finishes after it', used === 'allow' && lateGrant === null && (await claim(slow)) !== 'allow', used);
}
{
  const s = shop();
  const [first, second] = [s.order(1), s.order(2)];
  await wait(10);
  await s.press();
  const outcomes = [await first, await second];
  check('with two at once, a press serves the one on the panel', !outcomes[0].executed && outcomes[1].executed && s.orders.join() === '2', s.orders);
  check('and the other one ending leaves the panel as it is', /^authorized/.test(s.status.textContent), s.status.textContent);
}
{
  const s = shop();
  const terms = { item: 'house_blend', quantity: 1 };
  await s.authority.authorize({ provider_id: 'shop', action: 'order_item', material_terms: terms });
  const candidate = { provider: 'shop', tool: 'order_item', arguments: { material_terms: terms } };
  check('a candidate or an authorization with no request id is never enough',
    (await s.authority.evaluate(candidate)) === 'indeterminate' && (await s.authority.claim(candidate)).disposition === 'indeterminate' &&
    (await s.authority.claim({ ...candidate, request_id: 'x' })).disposition === 'indeterminate', 'it was allowed');
}

console.log(`\n${failures.length ? '✗ FAILURES' : '✓ ALL PASS'} — ${pass} passed, ${failures.length} failed.`);
process.exit(failures.length ? 1 : 0);
