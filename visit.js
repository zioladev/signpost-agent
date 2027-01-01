// visit.js: the window that Signpost works in, and the line to the page inside it.
//
// One window, one page at a time, one call at a time. The page needs its side of the line,
// reference-providers/kit/bridge.js, which also describes the messages. This file knows no
// tool, no provider and no journey: whoever drives it says where to go and what to call.
//
// Every call is bound to the origin it was offered by, the document that offered it, the
// port that document was given and its own request id. The window itself is asked for that
// document right before each call, because an old page can keep its port and go on answering.
// Each question carries its own id, and only the answer to that very question counts.
//
// Anything unexpected stops all of it: the page was replaced, went silent or kept the
// window, the window closed, or a call ended with an error or with nothing to show how.
// From there the only way on is recover(), which takes a real press on Signpost's own page
// and starts with a fresh window.
//
// A fresh window only restores the line. While any call of this session is unresolved, no
// tool runs and the window goes nowhere else, at any site. Two things end that hold:
//   - `acknowledged`: the visitor presses to say that they have checked for themselves
//   - `late`: the page's own answer to that call, after all. It counts because it can only
//     come over the port that was given to the document that got the call, with that call's
//     id, which the bridge runs once and answers once
// Either goes beside the outcome, which stays unknown: a response that came later is what the
// page said, and not proof of how the call ended. Nothing is ever sent twice.
//
// It protects this page's session only. A reload of Signpost forgets it.
//
// The pause, and evidence kept beside an unknown outcome, follow Refraktor's results.js (Ziola).

export const PROTOCOL = 'webmcp-bridge/1';

const TIMES = {
  greet: 100, //      between greetings to a page that is loading
  arrive: 8000, //    for a page to answer its greeting
  handBack: 3000, //  for a page to give the window back
  ask: 1500, //       for the window to say which document it shows
  look: 250, //       between looks at whether the window has closed
  watch: 1000, //     between questions to the window
  silent: 10000, //   without an answer before the page counts as gone
  closing: 400, //    for a window that is closing to show that it has closed
  lastWord: 500, //   for a lost page's last answer, which may come just after the news
  cancelled: 5000, // for a cancelled call to say how it ended
};

const OUTCOMES = ['done', 'not_run', 'unknown'];
const pressed = (event) => event?.isTrusted === true && event.type === 'click';
const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });

/** Still open: the visitor hasn't said that they checked, and the page never said how it ended. */
export const isUnresolved = (call) => call.outcome === 'unknown' && !call.acknowledged
  && !['done', 'not_run'].includes(call.late?.outcome);

/**
 * @param {(visit: object) => void} [onChange]  told whenever something a person could see has changed
 * @param {string} [standby]                    Signpost's own blank page, where the window rests between sites
 */
export function createVisit({ onChange = () => {}, standby = '/standby.html', self = window, times } = {}) {
  const t = { ...TIMES, ...times };
  const home = new URL(standby, self.location.href).href;
  const calls = []; // every call of this session, in order
  const seen = new Set(); // documents that have been greeted, so that an old one can't come back
  let win = null;
  let page = null; // { url, origin, port, doc, path, tools, leaving, heard, misses }
  let moving = false;
  let closing = false; // the page has been asked to give the window back, so that it can close
  let stopped = null; // { reason, origin }
  let wanted = null; // where the window was last sent

  const visit = {
    get phase() { return stopped ? 'stopped' : moving ? 'moving' : closing ? 'closing' : held() ? 'held' : page ? 'open' : win ? 'ready' : 'idle'; },
    get stopped() { return stopped; },
    get origin() { return page?.origin ?? null; },
    get address() { return page?.url ?? null; }, // where Signpost sent it for that page
    get heading() { return moving ? wanted : null; }, // the address that it is on its way to
    get tools() { return !stopped && !moving && !closing && !held() && page ? page.tools : []; },
    get path() { return page?.path ?? null; },
    get calls() { return calls; },
    get callsHere() { return calls.filter((c) => c.sent && c.page === page); }, // since this page came into the window
    get unresolved() { return calls.filter(isUnresolved); },
    start, goTo, call, close, recover, acknowledge,
  };
  const changed = () => onChange(visit);
  const underWay = () => calls.find((c) => !c.outcome);
  const held = () => calls.some(isUnresolved);

  // ── the window ────────────────────────────────────────────────────────────

  // Opens the window. Needs a real press on Signpost's own page, for the first and every fresh one.
  function start(event) {
    if (!pressed(event) || closing) return false;
    if (win && !stopped) return true;
    const fresh = self.open('', '_blank', 'popup,width=720,height=820');
    if (!fresh) return false; // the browser blocked it
    // While the window is blank it is ours, so no page in it ever gets to see or move Signpost.
    fresh.opener = null;
    // Firefox lets a page close a tab that has no history, through the source of a message.
    if (self.history.length < 2) self.history.pushState(self.history.state, '');
    try { win?.close(); } catch { /* it isn't ours to close any more */ }
    win = fresh;
    page = null;
    stopped = null;
    lookAfter(fresh);
    changed();
    return true;
  }

  // The way on after a stop: a press, a fresh window, and a new line to the same address.
  // It settles nothing. What was unresolved still is, and still holds everything back.
  async function recover(event) {
    if (!stopped) return { ok: false, reason: 'not_stopped' };
    if (!start(event)) return { ok: false, reason: pressed(event) ? 'blocked' : 'needs_press' };
    return wanted ? travel(wanted) : { ok: true };
  }

  // Takes the window to an address. Resolves to { ok, reason } once a page there has answered, or won't.
  async function goTo(address) {
    if (!stopped && held()) return { ok: false, reason: 'unresolved' };
    return travel(address);
  }

  // Closes the window, because nothing is left to do in it. That isn't a loss, so nothing stops. While a call
  // is open or unresolved it stays. Resolves to what really came of it:
  //   closed   it is gone, and the next press opens a fresh one
  //   left     it wouldn't close, but it is back on our own blank page and goes on from there
  //   kept     the page didn't give it back, so it is still there and still the one that is used
  async function close() {
    if (!win || !page?.port || stopped || moving || closing || underWay() || held()) return 'kept';
    const mine = win, old = page;
    closing = old.leaving = true;
    changed();
    const back = await handBack(mine, old, () => mine.closed);
    if (back) mine.close();
    for (const end = Date.now() + t.closing; back && !mine.closed && Date.now() < end;) await wait(25);
    closing = false;
    if (stopped) return 'kept';
    if (mine.closed || back) page = wanted = null; else Object.assign(old, { leaving: false, heard: Date.now(), misses: 0 });
    if (mine.closed) win = null;
    changed();
    return mine.closed ? 'closed' : back ? 'left' : 'kept';
  }

  // Only the page itself can give the window back. Then it is on our own page, and ours to move or close.
  async function handBack(mine, old, over = () => false) {
    old.port.postMessage({ type: 'leave', to: home });
    const atHome = () => { try { return mine.location.href === home; } catch { return false; } };
    for (const end = Date.now() + t.handBack; !over() && !atHome() && Date.now() < end;) await wait(25);
    return atHome();
  }

  async function travel(address) {
    const url = URL.canParse(address) ? new URL(address) : null;
    if (url?.protocol !== 'https:' || url.username || url.password) return { ok: false, reason: 'not_https' };
    if (!win) return { ok: false, reason: 'needs_press' };
    if (stopped) return { ok: false, reason: 'stopped' };
    if (moving || closing || underWay()) return { ok: false, reason: 'busy' };
    const mine = win;
    const over = () => stopped || win !== mine;
    const ended = () => ({ ok: false, reason: stopped?.reason ?? 'stopped' });
    const old = page;
    moving = true;
    wanted = url.href;
    changed();

    if (old) {
      old.leaving = true;
      const back = await handBack(mine, old, over);
      if (over()) return ended();
      if (!back) return stop('kept'), ended();
    }

    const next = page = { url: url.href, origin: url.origin, port: null, tools: [], heard: Date.now(), misses: 0 };
    try { mine.location.replace(url.href); } catch { return stop('kept'), ended(); }
    await greet(next, over);
    if (over()) return ended();
    if (!next.port) return stop('no_answer'), ended();
    moving = false;
    next.heard = Date.now();
    changed();
    return { ok: true };
  }

  // Greets whatever arrives, at that origin and no other. Each greeting carries its own port,
  // and the first one that a new document answers becomes the line.
  async function greet(to, over) {
    const spare = [];
    for (const end = Date.now() + t.arrive; !to.port && !over() && Date.now() < end; await wait(t.greet)) {
      const { port1, port2 } = new MessageChannel();
      spare.push(port1);
      port1.onmessage = ({ data: m }) => {
        if (to.port) { if (to.port === port1) hear(to, m); return; }
        if (over() || m?.type !== 'ready' || typeof m.doc !== 'string' || seen.has(m.doc) || !Array.isArray(m.tools)) return;
        seen.add(m.doc);
        Object.assign(to, { port: port1, doc: m.doc, path: m.path === 'native' ? 'native' : 'page', tools: m.tools });
      };
      try { win.postMessage({ p: PROTOCOL, type: 'hello' }, to.origin, [port2]); } catch { /* not there yet */ }
    }
    for (const port of spare) if (port !== to.port) port.close();
  }

  // Asks the window, not the port, which document it shows now. null when nothing answers in
  // time. An answer that comes later is nobody's: it says what was true for another question.
  function where(at) {
    return new Promise((resolve) => {
      const from = win;
      const ask = crypto.randomUUID();
      const hearHere = (e) => {
        if (e.source === from && e.origin === at.origin && e.data?.p === PROTOCOL && e.data.type === 'here' && e.data.ask === ask) finish(e.data.doc);
      };
      const timer = setTimeout(finish, t.ask, null);
      function finish(doc) {
        clearTimeout(timer);
        self.removeEventListener('message', hearHere);
        resolve(doc);
      }
      self.addEventListener('message', hearHere);
      from.postMessage({ p: PROTOCOL, type: 'where', ask }, at.origin);
    });
  }

  function lookAfter(mine) {
    let asked = Date.now();
    let asking = false;
    const timer = setInterval(async () => {
      if (stopped || win !== mine) return clearInterval(timer);
      if (closing) return; // close() finds out for itself
      if (mine.closed) return stop('closed');
      const at = page;
      if (moving || !at || asking || Date.now() - asked < t.watch) return;
      asked = Date.now();
      asking = true;
      const doc = await where(at);
      asking = false;
      if (stopped || moving || closing || page !== at) return;
      if (doc === at.doc) Object.assign(at, { heard: Date.now(), misses: 0 });
      else if (doc) stop('replaced');
      // Counted as well as timed, because a browser slows the clock of a page in the background.
      else if (++at.misses >= 3 && Date.now() - at.heard > t.silent) stop('silent');
    }, t.look);
  }

  // Suspends everything, at once. The line is dead from here: only a last answer is still heard on it.
  function stop(reason) {
    if (stopped) return;
    const now = stopped = { reason, origin: page?.origin ?? null };
    // A page also says that it is leaving when its window closes, a moment before that shows.
    if (reason === 'replaced') setTimeout(() => { if (stopped === now && win.closed) { now.reason = 'closed'; changed(); } }, t.closing);
    moving = false;
    const call = underWay();
    if (call) giveUp(call, t.lastWord, 'The page was lost after the call had been sent, and nothing shows how it ended.');
    changed();
  }

  // ── calls ─────────────────────────────────────────────────────────────────

  // Resolves to the call's own record, with `outcome`: done, not_run or unknown (see the bridge).
  // A tool that threw is unknown as well, because an error doesn't show that nothing happened.
  function call(name, args = {}, { signal } = {}) {
    const at = page;
    const record = { id: crypto.randomUUID(), origin: at?.origin ?? null, tool: name, args: structuredClone(args), path: at?.path ?? null, outcome: null };
    const settled = new Promise((resolve) => { Object.defineProperty(record, 'resolve', { value: resolve }); });
    Object.defineProperty(record, 'page', { value: at });
    const refuse = (why) => { settle(record, { outcome: 'not_run', error: `Not run: ${why}` }); return settled; };
    const busy = underWay();
    calls.push(record);

    if (stopped) return refuse('everything is stopped until the visitor opens a fresh window.');
    if (held()) return refuse('an earlier call may have gone through, and nobody has settled that yet.');
    if (!at?.port || moving || closing) return refuse('no page is open.');
    if (busy) return refuse('another call is still under way.');
    const tool = at.tools.find((x) => x?.name === name);
    if (!tool) return refuse('this page doesn\'t offer that tool.');
    if (signal?.aborted) return refuse('it was cancelled first.');
    signal?.addEventListener('abort', () => giveUp(record, t.cancelled, 'It was cancelled after it had been sent, and nothing shows how it ended.'), { once: true });

    where(at).then((doc) => {
      if (record.outcome) return;
      if (stopped || moving || page !== at) return void refuse('the page was left.');
      if (doc !== at.doc) {
        refuse('the window no longer shows the page that offered this tool.');
        if (doc) stop('replaced');
        return;
      }
      record.sent = true;
      at.port.postMessage({ type: 'call', id: record.id, doc: at.doc, tool, args: record.args });
      changed();
    });
    changed();
    return settled;
  }

  // Cancels at the page, which is where it counts, and waits a moment for its answer.
  function giveUp(record, ms, why) {
    if (record.outcome) return;
    if (!record.sent) return void settle(record, { outcome: 'not_run', error: 'Not run: it was stopped before it was sent.' });
    record.page.port.postMessage({ type: 'cancel', id: record.id });
    setTimeout(() => { if (!record.outcome) settle(record, { outcome: 'unknown', error: why }); }, ms);
  }

  // `fromSite` marks an answer as the page's own words, and not something that is said here.
  function hear(from, m) {
    if (m?.type === 'result') {
      const record = calls.find((c) => c.id === m.id && c.page === from);
      if (!record) return;
      // Only text can be kept and shown exactly as the page gave it. Writing out anything else could change it.
      const clear = OUTCOMES.includes(m.outcome) && [m.result, m.error].every((x) => x === undefined || typeof x === 'string') && (m.outcome !== 'done' || m.result !== undefined);
      settle(record, clear
        ? { outcome: m.outcome, fromSite: true, ...(m.result !== undefined && { result: m.result }), ...(m.error !== undefined && { error: m.error }) }
        : { outcome: 'unknown', error: 'The page answered in a way that can\'t be read.' });
    } else if (m?.type === 'leaving' && from === page && !from.leaving) stop('replaced');
  }

  function settle(record, answer) {
    if (!record.outcome) {
      Object.assign(record, answer);
      record.resolve(record);
      if (record.outcome === 'unknown') stop('unknown');
    } else if (record.outcome === 'unknown' && !record.late) record.late = answer;
    else return;
    changed();
  }

  // The visitor says that they have checked for themselves. The outcome stays unknown.
  function acknowledge(event, id) {
    const record = calls.find((c) => c.id === id && isUnresolved(c));
    if (!pressed(event) || !record) return false;
    record.acknowledged = true;
    changed();
    return true;
  }

  // A site can't notice that Signpost reloaded or went elsewhere, so it is told.
  self.addEventListener('pagehide', () => { if (win) stop('left'); });

  return visit;
}
