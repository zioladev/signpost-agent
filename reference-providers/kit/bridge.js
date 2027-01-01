// kit/bridge.js — added December 2026, after the challenge. Shared, identical across providers.
//
// Lets a site that opened this page in a window use the tools that this page registered,
// in any browser, with nothing installed. A page can't call another site's WebMCP tools,
// so the two pages talk over a private MessagePort and this page runs the tool itself.
//
// It runs the very function that the page registered, and never goes through the browser's
// WebMCP, even where there is one. WebMCP gives a tool and its caller nothing in common that
// says which call a run belongs to, so with another agent on the page a cancel or an answer
// could be put down to the wrong call. Here each run is bound to its request by the call
// itself. `path` in `ready` says so: it is always 'page'. An agent that uses the browser's
// WebMCP is not affected.
//
// Nothing here knows a tool, a provider or a journey, and nothing here can approve: a
// consequential tool still discloses its terms on this page and waits for a press here
// (kit/authorize-panel.js, kit/authority.js).
//
// Every call is bound to the asking site (the provider's own list), this document, this
// port and one request id, and is checked again right before the tool runs.
//
// Messages to the page, by postMessage to its exact origin:
//   { p, type: 'hello' } + one port   repeated by the opener until `ready` arrives
//   { p, type: 'where', ask }         answered { p, type: 'here', ask, doc }: which document is
//                                     here now? `ask` is the question's own id, so that a late
//                                     answer can't pass for the answer to another question
// On the port, to the page:
//   { type: 'call', id, doc, tool, args }   `tool` is the whole entry from `ready`
//   { type: 'cancel', id }
//   { type: 'leave', to }                   hands the window back to a page of the asking site
// On the port, from the page:
//   { type: 'ready', doc, path, tools }
//   { type: 'result', id, outcome, result?, error? }
//        done     the tool answered: `result` is what it said, as text
//        not_run  refused here, before the tool
//        unknown  the tool was started and nothing establishes how it ended. A tool that
//                 throws ends like this too, with what it said in `error`: it may have acted
//                 first. One that wants to say that nothing changed has to answer so
//   { type: 'leaving' }                     this document is going, and the port with it. The
//                                           result of a call it cut short may come just after
//
// The check against the offered tool is adapted from Refraktor's bridge.js (Ziola).
import { pageTools } from './webmcp.js';

export const PROTOCOL = 'webmcp-bridge/1';

const describe = (tool) => ({
  name: tool.name,
  description: tool.description ?? '',
  inputSchema: tool.inputSchema ?? {},
});

const asText = (value) => (typeof value === 'string' ? value : JSON.stringify(value ?? null));

/**
 * @param {string[]} origins    exact origins that may use this page's tools
 * @param {number} [settleMs]   how long a cancelled tool gets to say how it ended
 */
export function openBridge({ origins = [], settleMs = 3000 } = {}) {
  if (typeof window === 'undefined' || window.top !== window) return; // only as a page of its own

  let doc = crypto.randomUUID();
  let channel = null; // one per document
  let leaving = false;

  window.addEventListener('message', ({ data, origin, source, ports }) => {
    if (data?.p !== PROTOCOL || !origins.includes(origin) || !source || leaving) return;
    if (data.type === 'where') {
      if (typeof data.ask === 'string') source.postMessage({ p: PROTOCOL, type: 'here', ask: data.ask, doc }, origin);
      return;
    }
    // With no tools yet, the next greeting may find them.
    if (data.type !== 'hello' || ports.length !== 1 || channel || !pageTools.size) return;

    const mine = channel = { origin, source, port: ports[0], used: new Set(), call: null };
    mine.port.onmessage = (e) => hear(mine, e.data);
    mine.port.postMessage({ type: 'ready', doc, path: 'page', tools: [...pageTools.values()].map(describe) });
  });

  function hear(from, m) {
    if (from !== channel || leaving) return;
    if (m?.type === 'call') run(from, m);
    else if (m?.type === 'cancel') { if (from.call && from.call.id === m.id) from.call.stop.abort(); }
    else if (m?.type === 'leave' && !from.call && URL.canParse(m.to) && new URL(m.to).origin === from.origin) {
      window.location.replace(m.to);
    }
  }

  async function run(from, { id, doc: askedOf, tool: offered, args }) {
    if (id === undefined || from.used.has(id)) return; // one request, one run
    from.used.add(id);
    const say = (answer) => from.port.postMessage({ type: 'result', id, ...answer });
    const refuse = (why) => say({ outcome: 'not_run', error: `Not run: ${why}` });

    if (askedOf !== doc) return refuse('this is not the page that offered the tool.');
    if (from.call) return refuse('another call is still under way on this page.');
    const call = from.call = { id, stop: new AbortController() };
    // Nobody is left to hear the answer once the asking window has closed.
    const watch = setInterval(() => { if (from.source.closed) call.stop.abort(); }, 1000);
    try {
      // From here to the tool there is no wait, so what is checked is what runs.
      const tool = pageTools.get(offered?.name);
      if (!tool || JSON.stringify(describe(tool)) !== JSON.stringify(offered)) {
        return refuse('the page changed or removed this tool after it was offered.');
      }
      say(await outcomeOf(tool, { ...args }, call.stop.signal));
    } finally {
      clearInterval(watch);
      from.call = null;
    }
  }

  function outcomeOf(tool, args, signal) {
    const ran = (async () => tool.execute(args, { signal }))().then(
      (value) => ({ outcome: 'done', result: asText(value) }),
    ).catch((e) => ({ outcome: 'unknown', error: `The tool ended with an error or an unreadable answer, which doesn't show whether anything changed. ${e}` }));
    // After a cancel only the tool's own answer establishes anything, and it gets a moment to give it.
    const silent = new Promise((resolve) => {
      signal.addEventListener('abort', () => setTimeout(resolve, settleMs, {
        outcome: 'unknown', error: 'It was cancelled after it had started, and the page never said how it ended.',
      }), { once: true });
    });
    return Promise.race([ran, silent]);
  }

  // Leaving ends the call. The tool's own last word usually still goes out, and browsers
  // differ on whether it goes before or after `leaving`.
  window.addEventListener('pagehide', () => {
    leaving = true;
    channel?.call?.stop.abort();
    channel?.port.postMessage({ type: 'leaving' });
  });

  // A browser can bring back a page it had put away. It comes back as a new document with no
  // channel, so nothing that was bound to the old one fits it.
  window.addEventListener('pageshow', (e) => {
    if (!e.persisted) return;
    doc = crypto.randomUUID();
    channel = null;
    leaving = false;
  });
}

export default { openBridge, PROTOCOL };
