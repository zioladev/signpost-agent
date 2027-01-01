// visit-notice.js: says on Signpost's own page why the work stopped, and holds the only way on.
//
// Call it from createVisit's onChange with a place on the page. It is empty while all is well.
// It is plain on purpose: the look is a separate piece of work.

const host = (origin) => (origin ? new URL(origin).host : 'the site');

const WHY = {
  replaced: (site) => `The page at ${site} changed while Signpost was using it, and Signpost didn't do that.`,
  silent: (site) => `The page at ${site} stopped answering.`,
  closed: (site) => `The window for ${site} was closed, or its page cut the connection.`,
  kept: (site) => `${site} kept the window, so Signpost can't move on in it.`,
  no_answer: (site) => `${site} didn't answer, so Signpost can't use it from here.`,
  unknown: (site) => `${site} never said how the last step ended.`,
  left: (site) => `This page was left while Signpost was working at ${site}.`,
};
// A page can look closed from here and not be.
const UNSAFE = ' If the old one is still open, don\'t type anything into it.';
// The browser can put a fresh window in the same process as a frozen page at the same site, where
// it never loads. Signpost can't close a frozen window, and the visitor can.
const STUCK = (site) => ` First close every window that's still open at ${site}, without typing anything into it, because a stuck page can hold up a fresh one, sometimes for half a minute after it's closed.`;
const BEFORE = { replaced: () => UNSAFE, closed: () => UNSAFE, silent: STUCK, no_answer: STUCK };

/** @param {HTMLElement} place  @param {ReturnType<import('./visit.js').createVisit>} visit */
export function showNotice(place, visit) {
  const make = (tag, text) => Object.assign(place.ownerDocument.createElement(tag), { textContent: text });
  const button = (text, press) => {
    const b = make('button', text);
    b.type = 'button';
    b.addEventListener('click', press);
    return b;
  };
  const { stopped, unresolved } = visit;
  const parts = [];

  if (stopped) {
    parts.push(make('p', WHY[stopped.reason](host(stopped.origin))));
    parts.push(make('p', `Everything is stopped. To go on, open a fresh window.${BEFORE[stopped.reason]?.(host(stopped.origin)) ?? ''}`));
  }
  for (const call of unresolved) {
    const line = make('p', `Unknown: ${call.tool} at ${host(call.origin)} may have gone through. Nothing more runs until you say that you've checked there. `);
    line.append(button('I\'ve checked', (e) => visit.acknowledge(e, call.id)));
    parts.push(line);
  }
  if (stopped) {
    const blocked = make('p', '');
    parts.push(button('Open a fresh window', async (e) => {
      if ((await visit.recover(e)).reason === 'blocked') blocked.textContent = 'Your browser blocked the window. Allow pop-ups for Signpost, then press again.';
    }), blocked);
  }
  place.setAttribute('role', 'alert');
  place.hidden = parts.length === 0;
  place.replaceChildren(...parts);
}
