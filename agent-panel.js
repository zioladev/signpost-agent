// agent-panel.js: the conversation on Signpost's own page. The visitor and the agent talk, and beside
// that stands what each site answered.
//
// It shows values that agent.js and visit.js hold, and nothing else. It plays no sequence and never reads
// the agent's words to decide what to show. What the agent says stands in the conversation, as its words.
// What came of it is put together by outcomes.js from the sites' own answers, one line for each thing,
// with every answer whole underneath.
//
// index.html puts it up when the agent's address says that it is on. It can't be put up without a model
// and without words that say what is sent to that model.
//
// The look is plain on purpose, in agent-panel.css, which goes by these:
//   the place itself   data-state: one of the names in SAYS, data-doubt while a call is unresolved, and
//                      data-asks from when the agent has answered until they begin their reply
//   each part of it    data-part: intro, talk, now, notice, request, stop, privacy, outcomes, steps
//   each message       data-who: visitor or agent
//   each line          data-state: a state from outcomes.js
import { createAgent } from './agent.js';
import { readable } from './as-written.js';
import { bySite } from './outcomes.js';
import { showNotice } from './visit-notice.js';

const host = (address) => (address ? new URL(address).host : 'the site');

/**
 * Which state it is in, read from the agent and its window right now. null for an instant between
 * two of them, like after a stop has been lifted and before the agent has gone on.
 */
export function stateOf({ status, visit }) {
  if (status !== 'paused') return status; // idle, thinking, looking, moving, calling or waiting
  if (visit.phase === 'stopped') return 'stopped';
  if (visit.phase === 'moving') return 'reopening';
  return visit.phase === 'held' ? 'held' : null;
}

const TROUBLE = {
  stopped: 'Stopped. Write to go on from here.',
  too_long: 'That took more steps than Signpost allows at once. Write to go on from here.',
  model_failed: 'The agent didn\'t answer. Write again to try once more.',
  failed: 'Something went wrong at Signpost, so it stopped. Write to go on from here.',
};
const CLOSED = {
  spent: 'The agent is closed for now, because the spending limit for this demonstration is used up.',
  off: 'The agent is turned off right now.',
  busy: 'Too many requests are coming in right now. Try again in a few minutes.',
  full: 'This conversation has grown too long for the agent. Reload the page to start a new one.',
};

// What the agent looked up when Signpost gave it this very address: the need that it came first for, or
// else the last one that it came up for. Another address at the same site is there for something else.
// It is the agent's wording, so it stands in quotation marks.
function neededAt(steps, address) {
  const at = (m) => m && new URL(m.surface_url).href === new URL(address).href, lookups = steps.filter((s) => s.kind === 'lookup');
  const need = (lookups.findLast((s) => at(s.matches[0])) ?? lookups.findLast((s) => s.matches.some(at)))?.need;
  return need ? ` for “${need}”` : '';
}
// Why there is a window beside this page while it is the visitor's turn, and that it asks nothing of them.
const BESIDE = ({ visit, steps }) => (visit.phase === 'open' ? `The other window is ${host(visit.origin)}, opened${neededAt(steps, visit.address)}. There's nothing to approve there right now.` : '');

// What it is doing now. Why it stopped, and what is in doubt, is the notice's to say.
const SAYS = {
  idle: () => '',
  waiting: (agent) => (agent.trouble === 'closed' ? Object.hasOwn(CLOSED, agent.closed) ? CLOSED[agent.closed] : CLOSED.off : TROUBLE[agent.trouble] ?? BESIDE(agent)),
  thinking: ({ visit }) => `Working out the next step.${visit.phase === 'ready' ? ' The other window is for the sites it visits.' : ''}`,
  looking: ({ about }) => `Asking Signpost where to “${about}”.`,
  moving: ({ about, steps }) => `Going to ${host(about)}${neededAt(steps, about)}.`,
  calling: ({ visit }) => `Working at ${host(visit.origin)}.`,
  stopped: () => 'Stopped.',
  reopening: ({ visit }) => `Traveling to ${host(visit.heading)} again.`,
  held: () => 'Waiting for you to say that you\'ve checked.',
};
// Signpost can't see what a site is waiting for, so it says where to look and claims no more.
const THERE = (site) => `${site} has the request. If it needs your approval, that's on its own page, in the window that's already open. If you want something changed, write it here.`;
const PATIENT = 700; // ms that a call can take before that is worth saying

const LINE = { confirmed: 'Confirmed', not_done: 'Not done', unknown: 'Unknown', answered: 'Answered', open: 'Waiting for its answer' };
const LINES = {
  unknown: (site) => `${site} never said how this ended, so it may have gone through. Check there.`,
  answered: () => 'Nothing confirmed there so far.',
};

// The model is told to write plain text, and now and then it marks words as bold all the same. The marks would show.
const unstarred = (text) => text.replace(/\*\*([^*\n]+)\*\*/g, '$1');

const NO_START = {
  empty: 'Write what you need first.',
  blocked: 'Your browser blocked the window. Allow pop-ups for Signpost, then press again.',
  needs_press: 'Press Send yourself, because that is what opens the window.',
  closing: 'One moment. The last site\'s window is closing. Then press again.',
  busy: 'One moment. Signpost is still finding out how the last step ended.',
};

/**
 * @param {HTMLElement} place  an empty element on Signpost's own page
 * @param {{ resolver: object, model: Function, brief: string, disclosure: string, example?: string }} given
 *   resolver and model as createAgent takes them. brief says in a line, before anything is asked, whose
 *   model it is. disclosure is all of what goes to it, and opens under that line. example stands in the
 *   empty box until the first message.
 * @returns the agent
 */
export function createPanel(place, { resolver, model, brief, disclosure, example = '', makeAgent = createAgent } = {}) {
  if (typeof model !== 'function') throw new TypeError('The panel needs a model.');
  if (![brief, disclosure].every((text) => typeof text === 'string' && text.trim())) throw new TypeError('The panel has to say what goes to the model.');

  // Everything goes in as text, so nothing that a site or the model wrote can become part of the page.
  const make = (tag, text = '', ...inside) => {
    const el = Object.assign(place.ownerDocument.createElement(tag), { textContent: text });
    if (inside.length) el.append(...inside);
    return el;
  };
  const part = (name, el) => { el.dataset.part = name; return el; };
  const named = (name, el) => Object.assign(el, { className: name });

  const intro = part('intro', make('div', '', make('h2', 'Try Signpost'),
    make('p', 'Ask for coffee, a haircut, a palette check—or combine them. The agent works with the three demo providers shown here in a separate window. You approve orders and bookings on the provider\'s own page.')));
  const talk = part('talk', make('ol'));
  const now = part('now', make('p'));
  now.setAttribute('role', 'status');
  const notice = part('notice', make('div'));

  // One line, so that Enter sends it. The press has to be a click, because it opens the window, and Enter
  // makes the browser click the button.
  const need = Object.assign(make('input'), { name: 'message', type: 'text', maxLength: 2000, autocomplete: 'off', placeholder: example });
  const label = make('span', 'What do you need?');
  const go = Object.assign(make('button', 'Send'), { type: 'submit' });
  const halt = part('stop', Object.assign(make('button', 'Stop'), { type: 'button' }));
  const trouble = named('trouble', make('p'));
  trouble.setAttribute('role', 'alert');
  const form = part('request', make('form', '', make('label', '', label, need), make('div', '', go, halt), trouble));
  const privacy = part('privacy', make('div', '', make('p', brief), make('details', '', make('summary', 'Where your words go'), make('p', disclosure))));

  const sites = make('ol');
  const steps = make('ol');
  const outcomes = part('outcomes', make('section', '', make('h2', 'What each site answered'), sites,
    part('steps', make('details', '', make('summary', 'Every step'), steps))));

  form.addEventListener('submit', (e) => e.preventDefault());
  go.addEventListener('click', (e) => {
    const sent = agent.send(e, need.value);
    trouble.textContent = sent.ok ? '' : NO_START[sent.reason];
    if (sent.ok) need.value = '';
    need.focus();
  });
  halt.addEventListener('click', () => { agent.stop(); need.focus(); });
  need.addEventListener('input', () => { delete place.dataset.asks; });

  const STEP = {
    lookup: (s) => `Asked Signpost where to “${s.need}”: ${s.matches.map((m) => host(m.surface_url)).join(', ') || 'no site that could be read says it does that'}.${s.unread ? ` ${s.unread}` : ''}`,
    go: (s) => (s.ok ? `Traveled to ${host(s.site)}.` : `Couldn't work with ${host(s.site)}.`),
    call: ({ call: c, unchecked }) => `Asked ${host(c.origin)}: ${c.tool}.${c.outcome === 'not_run' ? ' It wasn\'t run.' : ''}${unchecked.length ? ` Signpost can't check these rules of that tool: ${unchecked.join(', ')}.` : ''}`,
    refused: (s) => `Didn't do something that the agent asked for: ${s.why}`,
    closed: (s) => `Closed the window, because ${host(s.site)} had confirmed.`,
    discarded: () => 'Dropped what the agent was saying, because everything had stopped.',
  };

  // One thing that a site was asked, with its answer as it came. Nothing in it is rewritten.
  const evidence = (c) => make('li', '', make('p', c.tool),
    make('pre', JSON.stringify(c.args, null, 2)),
    make('p', c.outcome === null ? 'No answer yet.' : c.outcome === 'unknown' ? 'Nothing shows how it ended.' : 'It answered:'),
    ...(c.result === undefined ? [] : [make('pre', readable(c.result))]),
    ...(c.error === undefined ? [] : [make('pre', c.error)]),
    ...(c.acknowledged ? [make('p', 'You said that you\'ve checked.')] : []),
    ...(c.late ? [make('p', 'A response came later. It doesn\'t change the outcome:'), make('pre', readable(c.late.result ?? c.late.error ?? c.late.outcome))] : []));
  const site = ({ origin, calls, lines }) => make('li', '', make('h3', host(origin)),
    ...lines.map(({ state, text }) => {
      const more = text ?? LINES[state]?.(host(origin)), p = make('p', '', make('strong', LINE[state]), ...(more ? [make('span', ` ${more}`)] : []));
      p.dataset.state = state;
      return p;
    }),
    make('details', '', make('summary', 'The full answer'), make('ol', '', ...calls.map(evidence))));

  // Draws a list again only where something changed, so that a screen reader isn't told twice and what
  // the visitor opened stays open.
  const kept = new Map();
  const draw = (list, items, build) => {
    const drawn = kept.get(list) ?? []; kept.set(list, drawn);
    items.forEach((item, i) => {
      const looks = JSON.stringify(item);
      if (drawn[i]?.looks === looks) return;
      const li = build(item);
      if (drawn[i]) {
        const was = drawn[i].li.children?.at?.(-1) ?? [...drawn[i].li.children].at(-1), is = [...li.children].at(-1);
        if (was?.open && is) is.open = true;
        drawn[i].li.replaceWith(li);
      } else list.append(li);
      drawn[i] = { looks, li };
    });
  };

  // The conversation scrolls in its own box, so it follows the newest message there, from its first line.
  // Anyone who has scrolled back up to read is left where they are, until they write.
  let put = 0;
  const isAway = () => talk.scrollTop < put - 4 && talk.scrollHeight - talk.clientHeight - talk.scrollTop > 40;
  const follow = () => { talk.scrollTop = kept.get(talk).at(-1).li.offsetTop; put = talk.scrollTop; };

  // Moves the page no further than it takes to show what the agent said and the place to reply under it.
  function bringUp() {
    const view = place.ownerDocument.defaultView;
    const top = Math.max(talk.getBoundingClientRect().top, kept.get(talk).at(-1).li.getBoundingClientRect().top) - 16;
    const by = Math.min(top, Math.max(0, form.getBoundingClientRect().bottom + 16 - view.innerHeight));
    if (by) view.scrollBy({ top: by, behavior: view.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  }

  let warned = '', slow = null, late = null; // the call that is taking its time, once it does
  let answered = 0; // how much had been said when the turn last came back to them with an answer

  function show(agent) {
    const { visit } = agent;
    const state = stateOf(agent);
    if (!state) return; // what comes next is told as well
    const running = !['idle', 'waiting'].includes(state);
    place.dataset.state = state;

    // While it is the visitor's turn and nothing is in doubt, the window is theirs. That they close it or
    // go elsewhere in it is no reason to warn them: the next message opens a fresh one.
    const theirs = !running && !visit.unresolved.length;
    const warns = theirs ? '' : JSON.stringify([visit.stopped, visit.unresolved.map((c) => c.id)]);
    if (warns !== warned) { warned = warns; showNotice(notice, theirs ? { stopped: null, unresolved: [] } : visit); }
    else if (theirs) notice.hidden = true;
    if (visit.unresolved.length) place.dataset.doubt = ''; else delete place.dataset.doubt;

    const call = state === 'calling' ? visit.calls.findLast((c) => c.sent && !c.outcome) : null;
    if (call?.id !== slow) {
      slow = call?.id; clearTimeout(late); late = null;
      if (call) late = setTimeout(() => { late = null; show(agent); }, PATIENT);
    }
    const text = agent.stopping ? 'Stopping. Finding out how the last step ended.' : call && !late ? THERE(host(call.origin)) : SAYS[state](agent);
    if (now.textContent !== text) now.textContent = text;
    now.hidden = !text;
    halt.hidden = !running || agent.stopping;
    label.textContent = agent.request === null ? 'What do you need?' : 'Your reply';
    intro.hidden = agent.request !== null;
    if (intro.hidden) need.placeholder = '';

    const said = agent.steps.filter((s) => s.kind === 'visitor' || s.kind === 'said');
    const more = said.length > (kept.get(talk)?.length ?? 0), away = isAway();
    draw(talk, said, (s) => { const li = make('li', '', make('span', s.kind === 'visitor' ? 'You' : 'Agent'), make('p', s.kind === 'said' ? unstarred(s.text) : s.text)); li.dataset.who = s.kind === 'visitor' ? 'visitor' : 'agent'; return li; });
    talk.hidden = !said.length;
    draw(sites, bySite(visit.calls), site);
    const did = agent.steps.filter((s) => s.kind !== 'visitor' && s.kind !== 'said');
    draw(steps, did, (s) => make('li', STEP[s.kind](s)));
    outcomes.hidden = !did.length;
    if (more && (!away || said.at(-1).kind === 'visitor')) follow();

    // The turn is theirs. Whether the agent asked something can't be told without reading its words, so
    // every answer of its is brought up like a question.
    const its = state === 'waiting' && !agent.trouble && said.at(-1)?.kind === 'said' ? said.length : 0;
    if (its === answered) return;
    answered = its;
    if (its) { place.dataset.asks = ''; bringUp(); } else delete place.dataset.asks;
  }

  const agent = makeAgent({ resolver, model, onChange: show });
  place.className = 'conversation';
  place.replaceChildren(make('div', '', intro, talk, now, notice, form, privacy), outcomes);
  show(agent);
  place.hidden = false;
  return agent;
}
