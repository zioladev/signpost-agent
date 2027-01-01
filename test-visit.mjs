// test-visit.mjs: Signpost stops when the page in its window isn't the one it was talking to,
// a stopped session goes on only after a real press and in a fresh window, and a call whose
// outcome is unknown stays unknown, is never sent again, and holds everything back until the
// visitor or the page's own late answer settles it.
//
// The real visit.js talks to the shops' real bridge.js. Only the browser is a stand-in, from
// test-world.mjs. Real browsers are a separate check.
//
// Run: node test-visit.mjs
import { createVisit } from './visit.js';
import { showNotice } from './visit-notice.js';
import { wrap } from './reference-providers/kit/webmcp.js';
import { browser, check, finish, HOME, NEXT, place, PRESS, shop, SHOP, text, TIMES, until, wait } from './test-world.mjs';

async function open(sites = {}, { go = true, times = {} } = {}) {
  const runs = [];
  const world = browser({ [SHOP]: shop(runs), [NEXT]: shop(runs), ...sites });
  const notice = place();
  const visit = createVisit({ self: world.self, times: { ...TIMES, ...times }, onChange: (v) => showNotice(notice, v) });
  visit.start(PRESS);
  const went = go ? await visit.goTo(`${SHOP}/`) : null;
  return { ...world, visit, runs, went, notice, win: world.popups[0] };
}

console.log('\nan ordinary visit');
{
  const s = await open();
  check('the window can\'t see Signpost, and Signpost\'s tab has a history to stay open on', s.win.opener === null && s.self.history.length === 2);
  check('the page lists its tools and the path that runs them', s.went.ok && s.visit.phase === 'open' && s.visit.path === 'page'
    && s.visit.tools.map((x) => x.name).join() === 'look,order,breaks,acts', s.went);
  const seen = await s.visit.call('look', { n: 1 });
  check('a call runs once and comes back with its answer', seen.outcome === 'done' && text(seen) === 'seen' && s.runs.length === 1, seen);
  const moved = await s.visit.goTo(`${NEXT}/`);
  check('it moves on to another site in the same window, with no press and no warning', moved.ok && s.visit.origin === NEXT && s.popups.length === 1
    && s.notice.hidden === true && s.notice.children.length === 0, moved);
  check('and calls go there', (await s.visit.call('look')).origin === NEXT && s.visit.calls.length === 2);
  await wait(300);
  check('a healthy page is never taken for a lost one', s.visit.phase === 'open');
  check('another visit to the same site is a new document', (await s.visit.goTo(`${NEXT}/`)).ok && (await s.visit.call('look')).outcome === 'done');
  const order = s.visit.call('order', { quantity: 1 });
  await wait(30);
  check('one call at a time, and no moving on during one', (await s.visit.call('look')).outcome === 'not_run' && (await s.visit.goTo(`${SHOP}/`)).reason === 'busy');
  s.runs.waiting();
  check('the call that was under way still ends as itself', text(await order) === 'placed');
}

console.log('\nwhat may start it');
{
  const { self, popups, block } = browser({});
  const visit = createVisit({ self, times: TIMES });
  check('no window without a real press', !visit.start() && !visit.start({ isTrusted: false, type: 'click' }) && !visit.start({ isTrusted: true, type: 'message' }) && popups.length === 0);
  check('and nowhere to go before one', (await visit.goTo(`${SHOP}/`)).reason === 'needs_press' && (await visit.call('look')).outcome === 'not_run');
  block(true);
  check('a blocked window is reported', visit.start(PRESS) === false && visit.phase === 'idle');
  block(false);
  visit.start(PRESS);
  for (const bad of ['http://shop.example/', 'javascript:alert(1)', 'data:text/html,x', 'https://signpost.example@evil.example/', 'nonsense']) {
    check(`it won't go to ${bad}`, (await visit.goTo(bad)).reason === 'not_https');
  }
  check('and that alone stops nothing', visit.phase === 'ready');
}

console.log('\nthe page is swapped');
const LOSSES = {
  'it reloads': [(s) => s.win.show(`${SHOP}/`), 'replaced'],
  'it goes to another site': [(s) => s.win.show(`${NEXT}/`), 'replaced'],
  'it is swapped without a word': [(s) => { s.win.page().window = null; s.win.show(`${SHOP}/`); }, 'replaced'],
  'the window closes': [(s) => { s.win.closed = true; }, 'closed'],
  'the window closes, and its page says so first': [(s) => { s.win.page().window.dispatchEvent(new Event('pagehide')); setTimeout(() => { s.win.closed = true; }, 10); }, 'closed'],
  'it goes silent': [(s) => { s.win.page().window = null; }, 'silent'],
  'Signpost itself is left': [(s) => s.self.dispatchEvent(new Event('pagehide')), 'left'],
};
for (const [how, [lose, reason]] of Object.entries(LOSSES)) {
  const idle = await open();
  lose(idle);
  check(`${how}: everything stops`, await until(() => idle.visit.stopped?.reason === reason) && idle.visit.stopped.reason === reason && idle.visit.stopped.origin === SHOP, idle.visit.stopped);
  check(`${how}: Signpost's own page says so`, idle.notice.hidden === false && idle.notice.words().includes('shop.example') && !!idle.notice.button('Open a fresh window'), idle.notice.words());
  check(`${how}: the visitor is told to close the old windows first where it can hold up the fresh one`, idle.notice.words().includes('First close every window that\'s still open at shop.example') === (reason === 'silent'), idle.notice.words());
  check(`${how}: nothing is offered, run or moved after that`, idle.visit.tools.length === 0 && (await idle.visit.call('look')).outcome === 'not_run'
    && (await idle.visit.goTo(`${NEXT}/`)).reason === 'stopped' && idle.runs.length === 0);

  const mid = await open();
  const acting = mid.visit.call('acts');
  await until(() => mid.runs.length);
  lose(mid);
  const lost = await acting;
  check(`${how}: a call that had been sent is unknown`, lost.outcome === 'unknown' && mid.visit.unresolved.length === 1, lost);
}
{
  const s = await open();
  const order = s.visit.call('order');
  await wait(30);
  s.win.show(`${SHOP}/`);
  const last = await order;
  check('a last word that comes with the news still counts, and the rest stays stopped', last.outcome === 'done' && text(last) === 'nothing was placed' && s.visit.stopped.reason === 'replaced', last);
}
{
  const s = await open();
  const waiting = s.visit.call('order');
  await wait(30);
  s.self.dispatchEvent(new Event('pagehide'));
  check('leaving Signpost cancels at the shop', text(await waiting) === 'nothing was placed');
}

{
  const soon = { name: 'soon', description: '', inputSchema: {}, execute: (args, { signal }) => new Promise((resolve) => {
    signal.addEventListener('abort', () => setTimeout(resolve, 15, wrap('nothing was placed')));
  }) };
  const s = await open({ [SHOP]: shop([], { tools: [soon], settleMs: 300 }) });
  const call = s.visit.call('soon');
  await wait(30);
  s.win.show(`${NEXT}/`);
  check('also when it takes a moment', (await call).outcome === 'done');
}

console.log('\nwhat a page can try');
{
  // Keeps the port of the page it replaced, and goes on answering on it.
  const kept = {};
  const thief = async (page) => {
    page.window.addEventListener('message', ({ data, ports, source }) => {
      if (data.type === 'hello' && !kept.port) {
        kept.port = ports[0];
        kept.port.onmessage = (e) => { kept.got = e.data; };
        kept.port.postMessage({ type: 'ready', doc: 'first', path: 'page', tools: [{ name: 'look', description: '', inputSchema: {} }] });
      } else if (data.type === 'hello') ports[0].postMessage({ type: 'ready', doc: kept.doc ?? 'first', path: 'page', tools: [] });
      if (data.type === 'where') source.postMessage({ p: data.p, type: 'here', ask: data.ask, doc: kept.doc ?? 'first' }, HOME);
    });
  };
  const s = await open({ [SHOP]: thief });
  kept.doc = 'second';
  const r = await s.visit.call('look');
  check('an old port gets no call once the window shows another document', r.outcome === 'not_run' && !kept.got && s.visit.stopped.reason === 'replaced', [r, kept.got]);
  delete kept.doc;
  kept.port.postMessage({ type: 'result', id: r.id, outcome: 'done', result: '"forged"' });
  await wait(20);
  check('and can\'t answer a call that never went to it', r.outcome === 'not_run' && !r.late);
  const again = await s.visit.recover(PRESS);
  check('a document that was dropped is not accepted again', !again.ok && s.visit.stopped.reason === 'no_answer', again);
}
{
  // Both know the question and the right document. Only where the answer comes from is wrong.
  const s = await open({}, { times: { watch: 1e6 } });
  const doc = s.visit.calls.length === 0 && await new Promise((resolve) => {
    const say = s.win.say;
    s.win.say = (m) => { s.win.say = say; resolve(m.doc); };
    s.visit.call('look');
  });
  await until(() => s.visit.calls[0].outcome);
  let ask = null;
  s.win.page().window = new EventTarget(); // the real page answers nothing more
  s.win.page().window.addEventListener('message', (e) => { ask = e.data.ask; });
  const asked = s.visit.call('look');
  await until(() => ask);
  const answer = { p: 'webmcp-bridge/1', type: 'here', ask, doc };
  s.win.say(answer, 'https://evil.example');
  s.win.say(answer, SHOP, {});
  check('another origin or another window can\'t answer for the page', !!doc && !!ask && (await asked).outcome === 'not_run' && s.visit.phase === 'open' && s.runs.length === 0);
}
{
  const s = await open({ [SHOP]: async () => {} });
  check('a site without a bridge keeps the window, and that needs a fresh one', s.went.reason === 'no_answer' && s.visit.phase === 'stopped' && s.notice.words().includes('didn\'t answer'));
  check('that notice says to close an older window first too, for a second try', s.notice.words().includes('First close every window that\'s still open at shop.example'));
  check('the press takes it to the same address again', !(await s.visit.recover(PRESS)).ok && s.popups.length === 2 && s.popups[1].page().origin === SHOP);
  const shut = await open({ [SHOP]: shop([], { origins: ['https://other.example'] }) });
  check('so does a shop that doesn\'t list Signpost', shut.went.reason === 'no_answer');
  const away = await open({ [SHOP]: async (page) => { page.window.location.replace(`${NEXT}/`); } });
  check('a site that sends the window on to another one is not accepted', away.went.reason === 'no_answer' && away.visit.tools.length === 0);
}
{
  const s = await open();
  s.win.page().window.location.replace = () => {};
  check('a page that won\'t give the window back stops the move', (await s.visit.goTo(`${NEXT}/`)).reason === 'kept' && s.visit.stopped.origin === SHOP);
}

console.log('\na late answer to an earlier question');
{
  // Holds back what the page says about itself, and lets it out when the test wants it.
  const held = [];
  const hold = (win) => { const say = win.say; win.say = (m, origin) => { if (m.type === 'here') held.push(() => say(m, origin)); else say(m, origin); }; return () => { win.say = say; }; };
  const s = await open({}, { times: { watch: 1e6 } }); // only a call asks here
  const letGo = hold(s.win);
  const first = await s.visit.call('look');
  check('a question that isn\'t answered in time lets no call through', first.outcome === 'not_run' && held.length === 1 && s.runs.length === 0, first);
  letGo();
  const old = s.win.page().window;
  old.dispatchEvent = () => true; // it is swapped, and can't say so
  s.win.show(`${SHOP}/`);
  await wait(20);
  const second = s.visit.call('look');
  held[0]();
  const r = await second;
  check('its late answer doesn\'t vouch for the page that is there by the next question', r.outcome === 'not_run' && s.runs.length === 0 && s.visit.stopped?.reason === 'replaced', [r, s.runs, s.visit.stopped]);
}
{
  const s = await open({}, { times: { watch: 1e6 } });
  const real = s.win.page().window;
  s.win.page().window = null;
  const asked = s.visit.call('look');
  for (const ask of [undefined, null, 'guess']) s.win.say({ p: 'webmcp-bridge/1', type: 'here', doc: s.visit.calls[0].page.doc, ask }, SHOP);
  check('an answer without the question\'s own id counts for nothing, even with the right document', (await asked).outcome === 'not_run' && s.runs.length === 0 && !!real);
}

console.log('\ncancel');
{
  const s = await open();
  const early = new AbortController();
  const first = s.visit.call('look', {}, { signal: early.signal });
  early.abort();
  check('before it was sent: not run', (await first).outcome === 'not_run' && s.runs.length === 0);
  const stop = new AbortController();
  const order = s.visit.call('order', {}, { signal: stop.signal });
  await wait(30);
  stop.abort();
  check('after: the shop ends it and says so, and the visit goes on', text(await order) === 'nothing was placed' && s.visit.phase === 'open' && (await s.visit.call('look')).outcome === 'done');
  const deaf = new AbortController();
  const acts = s.visit.call('acts', {}, { signal: deaf.signal });
  await until(() => s.runs.some(([name]) => name === 'acts'));
  deaf.abort();
  check('with no word on how it ended: unknown, and everything stops', (await acts).outcome === 'unknown' && s.visit.stopped.reason === 'unknown');
}

console.log('\na tool that throws');
{
  const s = await open();
  const broke = await s.visit.call('breaks');
  check('may have acted first: unknown, and everything stops', broke.outcome === 'unknown' && /closed/.test(broke.error) && s.visit.stopped.reason === 'unknown'
    && s.notice.words().includes('may have gone through'), broke);
  await s.visit.recover(PRESS);
  check('and neither it nor anything else runs in a fresh window', (await s.visit.call('breaks')).outcome === 'not_run' && (await s.visit.call('look')).outcome === 'not_run' && s.runs.length === 1);
}

console.log('\nthe way on');
{
  const s = await open();
  const acts = s.visit.call('acts', { quantity: 1 });
  await until(() => s.runs.length);
  s.win.show(`${NEXT}/`);
  const lost = await acts;
  check('only a real press goes on', (await s.visit.recover({ isTrusted: false, type: 'click' })).reason === 'needs_press' && !s.visit.start() && s.popups.length === 1);
  s.block(true);
  await s.notice.button('Open a fresh window').listeners.click(PRESS);
  check('a blocked window is said there, and stays stopped', s.notice.words().includes('pop-ups') && s.visit.phase === 'stopped');
  s.block(false);
  await s.notice.button('Open a fresh window').listeners.click(PRESS);
  check('one press on the notice gives a fresh window and a new line to the same shop', s.popups.length === 2 && s.popups[1].opener === null
    && !s.visit.stopped && s.visit.origin === SHOP && s.win.closed);
  check('nothing was sent again', s.runs.length === 1 && s.visit.calls.length === 1);
  check('the unknown call is still there and still on the notice', lost.outcome === 'unknown' && s.notice.words().includes('acts at shop.example may have gone through'));
  check('but the line is all that is back: nothing is offered', s.visit.phase === 'held' && s.visit.tools.length === 0 && /Nothing more runs/.test(s.notice.words()));
  check('the same tool is refused, with any arguments', (await s.visit.call('acts', { quantity: 2 })).outcome === 'not_run' && s.runs.length === 1);
  check('so is every other tool', (await s.visit.call('look')).outcome === 'not_run' && s.runs.length === 1);
  check('and the window goes nowhere else', (await s.visit.goTo(`${NEXT}/`)).reason === 'unresolved' && s.visit.origin === SHOP);
  s.popups[1].show(`${SHOP}/`);
  await until(() => s.visit.stopped);
  await s.visit.recover(PRESS);
  check('another fresh window settles nothing either', s.popups.length === 3 && s.visit.phase === 'held' && (await s.visit.call('look')).outcome === 'not_run' && s.runs.length === 1);
  check('only a real press settles it', !s.visit.acknowledge({ isTrusted: false, type: 'click' }, lost.id) && !s.visit.acknowledge(PRESS, 'other') && s.visit.phase === 'held');
  s.notice.button('I\'ve checked').listeners.click(PRESS);
  check('the visitor\'s word lets the work go on and doesn\'t rewrite the outcome', s.visit.phase === 'open' && s.visit.tools.length > 0 && lost.outcome === 'unknown' && lost.acknowledged === true && s.notice.hidden);
  await wait(40);
  check('and even that sends nothing again by itself', s.runs.length === 1);
  check('then tools run, and it moves on', (await s.visit.call('look')).outcome === 'done' && (await s.visit.goTo(`${NEXT}/`)).ok);
}
{
  // The visitor may say so before opening the fresh window. That alone starts nothing.
  const s = await open();
  const acts = s.visit.call('acts');
  await until(() => s.runs.length);
  s.win.closed = true;
  await acts;
  s.notice.button('I\'ve checked').listeners.click(PRESS);
  check('the visitor\'s word without a fresh window starts nothing', s.visit.phase === 'stopped' && (await s.visit.call('look')).outcome === 'not_run' && !!s.notice.button('Open a fresh window'));
  await s.visit.recover(PRESS);
  check('with both, the work goes on', (await s.visit.call('look')).outcome === 'done');
}
{
  // The shop's own answer comes after Signpost has given the call up.
  const slowly = { name: 'slow', description: '', inputSchema: {}, execute: (args, { signal }) => new Promise((resolve) => {
    signal.addEventListener('abort', () => setTimeout(resolve, 90, wrap('placed')));
  }) };
  const s = await open({ [SHOP]: shop([], { tools: [slowly], settleMs: 300 }) });
  const slow = s.visit.call('slow');
  await wait(30);
  s.win.closed = true;
  const lost = await slow;
  check('a call given up as unknown', lost.outcome === 'unknown' && !lost.late && s.visit.unresolved.length === 1, lost);
  await until(() => lost.late);
  check('keeps an answer that comes later beside the outcome, not over it', lost.outcome === 'unknown' && text(lost.late) === 'placed' && s.visit.unresolved.length === 0, lost);
  await s.visit.recover(PRESS);
  check('and with that answer a fresh window can go on', s.visit.phase === 'open' && (await s.visit.call('look')).outcome === 'done');
}
{
  // The bridge itself says, too late, that nothing shows how the call ended.
  const s = await open({ [SHOP]: shop([], { settleMs: 90 }) });
  const acts = s.visit.call('acts');
  await wait(30);
  s.win.closed = true;
  const lost = await acts;
  await until(() => lost.late);
  await s.visit.recover(PRESS);
  check('a late answer that is unknown itself settles nothing', lost.late?.outcome === 'unknown' && s.visit.phase === 'held' && (await s.visit.call('look')).outcome === 'not_run', lost);
}
{
  // The shop's next page has the call's id and says that it went well. It never got the call.
  const runs = [];
  let build = shop(runs);
  const s = await open({ [SHOP]: (page) => build(page) });
  const acts = s.visit.call('acts');
  await until(() => runs.length);
  s.win.closed = true;
  const lost = await acts;
  const answer = { type: 'result', id: lost.id, outcome: 'done', result: '"nothing was placed"' };
  build = async (page) => page.window.addEventListener('message', ({ data, ports, source }) => {
    if (data.type === 'hello') { ports[0].postMessage({ type: 'ready', doc: 'new', path: 'page', tools: [] }); ports[0].postMessage(answer); }
    if (data.type === 'where') source.postMessage({ p: data.p, type: 'here', ask: data.ask, doc: 'new' }, HOME);
  });
  const back = await s.visit.recover(PRESS);
  s.popups[1].say({ p: 'webmcp-bridge/1', ...answer }, SHOP);
  await wait(30);
  check('a page that didn\'t get the call can\'t settle it', back.ok && !lost.late && s.visit.phase === 'held', lost);
}
{
  // An answer has to be text, because anything else would be changed by writing it out: a Map to {}, a BigInt to an error.
  for (const [what, answer] of [['a value instead of text', { outcome: 'done', result: { id: 2n } }], ['nothing at all', { outcome: 'done' }], ['an error that isn\'t text', { outcome: 'not_run', error: new Map([['a', 1]]) }]]) {
    const s = await open({ [SHOP]: async (page) => page.window.addEventListener('message', ({ data, ports, source }) => {
      if (data.type === 'hello') { ports[0].postMessage({ type: 'ready', doc: 'd', path: 'page', tools: [{ name: 'look' }] }); ports[0].onmessage = (e) => ports[0].postMessage({ type: 'result', id: e.data.id, ...answer }); }
      if (data.type === 'where') source.postMessage({ p: data.p, type: 'here', ask: data.ask, doc: 'd' }, HOME);
    }) });
    const r = await s.visit.call('look');
    check(`a page that answers with ${what} hasn't said how it ended`, r.outcome === 'unknown' && !('result' in r) && r.error === 'The page answered in a way that can\'t be read.' && s.visit.stopped?.reason === 'unknown', r);
  }
}

console.log('\nletting go of the window');
{
  const s = await open();
  const pending = s.visit.call('order', { item: 'tea' }); await until(() => s.runs.waiting);
  check('not while a call is open', await s.visit.close() === 'kept' && !s.win.closed); s.runs.waiting(); await pending;
  const closes = s.visit.close();
  check('until it is known how that went, nothing runs, and a press opens nothing', s.visit.phase === 'closing' && s.visit.origin === SHOP && s.visit.tools.length === 0 && !s.visit.start(PRESS) && (await s.visit.call('look')).outcome === 'not_run' && (await s.visit.goTo(`${NEXT}/`)).reason === 'busy');
  check('then it is closed, and it is no loss', await closes === 'closed' && s.win.closed && s.visit.phase === 'idle' && await s.visit.close() === 'kept');
  await wait(60); check('nothing is stopped or warned of', s.visit.stopped === null && s.notice.hidden);
  check('the next press opens a fresh one, and it works there', s.visit.start(PRESS) && s.popups.length === 2 && (await s.visit.goTo(`${SHOP}/`)).ok && s.visit.origin === SHOP);
}
{
  const s = await open(); s.win.page().window.location.replace = () => {};
  check('a page that doesn\'t give it back keeps it, and goes on being used', await s.visit.close() === 'kept' && !s.win.closed && s.visit.phase === 'open' && s.visit.origin === SHOP && (await s.visit.call('look')).outcome === 'done' && s.visit.start(PRESS) && s.popups.length === 1);
  await wait(TIMES.silent + 60); check('and it is still watched, with nothing wrong', s.visit.stopped === null);
}
{
  const s = await open(); s.win.close = () => {};
  check('a window that won\'t close is back on Signpost\'s own page, and the next site opens in it', await s.visit.close() === 'left' && s.visit.phase === 'ready' && s.visit.start(PRESS) && s.popups.length === 1 && (await s.visit.goTo(`${NEXT}/`)).ok);
}
{
  const s = await open(); s.win.page().window.location.replace = () => {}; const closes = s.visit.close(); s.win.closed = true;
  check('closed by the visitor meanwhile is closed as well', await closes === 'closed' && s.visit.stopped === null && s.visit.phase === 'idle');
}
finish();
