// What Signpost's own page shows of a conversation. The real panel, agent, window link and bridge,
// with a scripted stand-in for the model and test-world.mjs for the browser. Real browsers are a
// separate check.
import { readdirSync, readFileSync } from 'node:fs';
import { createAgent } from './agent.js';
import { createPanel } from './agent-panel.js';
import { bySite, readCall } from './outcomes.js';
import { createResolver } from './resolver.js';
import { createVisit } from './visit.js';
import { wrap } from './reference-providers/kit/webmcp.js';
import { browser, check, finish, place, PRESS, shop, TIMES, until, wait } from './test-world.mjs';

const COFFEE = 'https://coffee.example', HAIR = 'https://hair.example';
const DECLARED = [{ surface_url: COFFEE, capabilities: [{ id: 'order_coffee', description: 'Order a coffee.' }] }, { surface_url: HAIR, capabilities: [{ id: 'book_haircut', description: 'Book a haircut.' }] }];
const lookup = () => createResolver({ fetch: async (url) => ({ ok: true, json: async () => (url === '/api/providers'
  ? { declaration_urls: DECLARED.map((d) => d.surface_url) } : DECLARED.find((d) => url.endsWith(encodeURIComponent(d.surface_url)))) }) });
const TOLD = 'What you write here goes to a test.', BRIEF = 'The agent is a script.';
const find = (capability) => ({ name: 'resolve_surface', args: { capability } });
const go = (surface_url) => ({ name: 'go_to_site', args: { surface_url } });
const use = (name, args = {}) => ({ name: `site__${name}`, args });
const toCoffee = [{ calls: [find('order a coffee')] }, { calls: [go(COFFEE)] }];
const toHair = [{ calls: [find('book a haircut')] }, { calls: [go(HAIR)] }];

function world(script, { sites = {}, resolver = lookup() } = {}) {
  const runs = [], turns = [];
  const w = browser({ [COFFEE]: shop(runs), [HAIR]: shop(runs), ...sites }), el = place();
  const agent = createPanel(el, {
    resolver, brief: BRIEF, disclosure: TOLD,
    model: async (turn) => { turns.push(turn); const next = script[turns.length - 1] ?? { say: 'That is all.' }; return typeof next === 'function' ? next(turn) : next; },
    makeAgent: (given) => createAgent({ ...given, makeVisit: (o) => createVisit({ ...o, self: w.self, times: TIMES }) }),
  });
  const box = el.all().find((n) => n.tag === 'input'), part = (name) => el.all().find((n) => n.dataset.part === name);
  return {
    ...w, agent, el, runs, turns, box, part, text: () => el.words(),
    write: (words, event = PRESS) => { box.value = words; el.button('Send').listeners.click(event); },
    press: (label) => el.button(label).listeners.click(PRESS),
    talk: () => part('talk').children.map((li) => `${li.dataset.who}: ${li.children[1].textContent}`),
    lines: () => part('outcomes').all().filter((n) => n.tag === 'p' && n.dataset.state).map((n) => `${n.dataset.state}| ${n.words()}`),
    is: (state, ms) => until(() => el.dataset.state === state, ms),
  };
}
// A tool that waits for approval, as the shops here do, and answers with the three fields.
const approval = (name, runs) => ({ name, description: name, inputSchema: { type: 'object' }, execute: ({ what }, { signal }) => new Promise((resolve) => {
  runs.press = () => { runs.push(what); resolve(wrap({ executed: true, confirmationId: `N-${runs.length}`, summary: what })); };
  signal.addEventListener('abort', () => resolve(wrap({ executed: false, summary: what, error: 'The request was withdrawn before it was approved.' })));
}) });

console.log('\nbefore anything is asked');
{
  const el = place(), given = { resolver: lookup(), model: async () => ({}), brief: BRIEF, disclosure: TOLD };
  const refused = (less) => { try { createPanel(el, { ...given, ...less }); return false; } catch (e) { return e instanceof TypeError; } };
  check('no place to ask without a model, or without saying what goes to it', refused({ model: undefined }) && refused({ disclosure: ' ' }) && refused({ brief: undefined }) && el.children.length === 0);
  const files = readdirSync('.').filter((f) => /\.(html|js|css)$/.test(f) && !f.startsWith('agent-panel.'));
  check('only the landing page puts it up', files.filter((f) => /import.*agent-panel\.js|createPanel\(/.test(readFileSync(f, 'utf8'))).join() === 'index.html');
  const s = world([]);
  check('it says what this is, whose model it is and where the words go, and shows nothing else', s.el.dataset.state === 'idle' && ['Try Signpost', 'three demo providers', "provider's own page", BRIEF, TOLD, 'What do you need?'].every((x) => s.text().includes(x)) && ['talk', 'now', 'notice', 'outcomes', 'stop'].every((p) => s.part(p).hidden));
  let prevented = 0; s.part('request').listeners.submit({ preventDefault() { prevented += 1; } });
  s.write('  '); const empty = s.text().includes('Write what you need first.');
  s.write('a coffee', { isTrusted: false, type: 'click' }); const script = s.popups.length === 0;
  s.block(true); s.write('a coffee');
  check('no words, no press or no window: it says which, and keeps what was written', empty && script && prevented === 1 && /Allow pop-ups/.test(s.text()) && s.box.value === 'a coffee' && s.turns.length === 0);
}

console.log('\na whole visit');
{
  const runs = [], tools = { [COFFEE]: shop([], { tools: [approval('buy', runs)] }), [HAIR]: shop([], { tools: [approval('book', runs)] }) };
  const s = world([
    { calls: [find('order a coffee'), find('book a haircut')] }, { calls: [go(COFFEE)] }, { calls: [use('buy', { what: 'Latte (12 oz)' })] },
    { calls: [go(HAIR)] }, { say: 'Your latte is ordered. Saturday has 10:00 and 11:00. How about 10:00?' },
    { calls: [use('book', { what: 'Haircut, 10:00' })] }, { say: 'About 30 minutes.' }, { calls: [{ name: 'withdraw_request' }, use('book', { what: 'Haircut, 11:00' })] }, { say: '<b>All</b> **done**, 2 ** 3.' },
  ], { sites: tools });
  s.write('a coffee and a haircut on Saturday');
  check('one press starts it: their words stand in the conversation, and the box is empty for the next', s.talk().join() === 'visitor: a coffee and a haircut on Saturday' && s.box.value === '' && s.popups.length === 1 && s.part('intro').hidden && !s.part('stop').hidden);
  await until(() => runs.press); const early = s.part('now').textContent; await wait(760);
  check('while a site has the request it says so, and where approving is, once that takes a moment', early === 'Working at coffee.example.' && /^coffee\.example has the request\. If it needs your approval, that's on its own page/.test(s.part('now').textContent), [early, s.part('now').textContent]);
  check('and claims nothing yet', s.lines().join() === 'open| Waiting for its answer', s.lines());
  runs.press(); await s.is('waiting');
  check('what is done is one line, in the site\'s own fields', s.lines().join() === 'confirmed| Confirmed  Latte (12 oz) · N-1', s.lines());
  check('the agent\'s question waits for them, with nothing open at the second site', s.talk().at(-1) === 'agent: Your latte is ordered. Saturday has 10:00 and 11:00. How about 10:00?' && s.part('stop').hidden && runs.length === 1 && s.el.all().some((n) => n.textContent === 'Your reply'));
  runs.press = null; s.write('ok'); await until(() => runs.press); s.write('how long does it take?'); await until(() => s.talk().at(-1) === 'agent: About 30 minutes.'); await wait(760);
  check('a question while the site waits: it is answered, and the page says again where the request is', /^hair\.example has the request\./.test(s.part('now').textContent) && s.lines().at(-1) === 'open| Waiting for its answer' && s.agent.visit.calls.length === 2, [s.part('now').textContent, s.lines()]);
  runs.press = null; s.write('make it 11'); await until(() => runs.press);
  check('a change while the site waits: only the newest request has a line', s.lines().join() === 'confirmed| Confirmed  Latte (12 oz) · N-1,open| Waiting for its answer', s.lines());
  runs.press(); await s.is('waiting');
  check('both stay done, and only what was approved ran', s.lines().join() === 'confirmed| Confirmed  Latte (12 oz) · N-1,confirmed| Confirmed  Haircut, 11:00 · N-2' && runs.join() === 'Latte (12 oz),Haircut, 11:00', s.lines());
  check('what the agent says is text, without marks for bold, in its own place, and never among what the sites said', s.talk().at(-1) === 'agent: <b>All</b> done, 2 ** 3.' && !s.part('outcomes').words().includes('All'));
  check('every full answer is there underneath, the withdrawn one too', /withdrawn before it was approved/.test(s.part('outcomes').words()) && s.part('outcomes').words().includes('"confirmationId": "N-2"'));
  check('and so is every step', ['Asked Signpost where to “order a coffee”: coffee.example.', 'Traveled to hair.example.', 'Asked hair.example: book.'].every((x) => s.part('steps').words().includes(x)), s.part('steps').words());
  s.popups[0].closed = true; await until(() => s.agent.visit.phase === 'stopped');
  check('closing the window afterwards is no reason to warn', s.part('notice').hidden);
}

console.log('\nthe agent\'s questions are easy to see');
{
  const s = world([{ say: 'Which size?' }, { say: 'Which milk?' }, { say: 'Which day?' }, { closed: 'busy' }]), talk = s.part('talk'), view = s.el.ownerDocument.defaultView, asks = () => 'asks' in s.el.dataset;
  // Every message is 300 high, in a box of 400, with the place to reply ending 100 below what the window shows.
  const add = talk.append, put = (v) => Math.max(0, Math.min(v, talk.scrollHeight - 400)); let at = 0; talk.clientHeight = 400;
  Object.defineProperty(talk, 'scrollTop', { get: () => at, set: (v) => { at = put(v); } });
  talk.append = (li) => { li.offsetTop = talk.children.length * 300; add(li); talk.scrollHeight = talk.children.length * 300; };
  talk.box = { top: 300, bottom: 700 }; s.part('request').box = { top: 720, bottom: 900 };
  s.write('a coffee'); const before = asks(); await s.is('waiting');
  check('the place to reply is lit once the agent has answered, and not before', !before && asks());
  check('the conversation is at the newest message, and the page moves just far enough', at === 200 && view.moves.join() === '116', [at, view.moves]);
  s.box.listeners.input(); check('it goes out as soon as they write', !asks());
  s.write('large'); check('and stays out while the agent works', !asks()); await s.is('waiting');
  check('the next question is brought up as well', asks() && at === 800 && view.moves.length === 2, [at, view.moves]);
  s.write('oat'); at = 100; await s.is('waiting');
  check('whoever has scrolled back to read is left there, with the place to reply lit', at === 100 && asks(), at);
  s.write('Saturday'); check('until they write', at === 1700, at); await s.is('waiting');
  check('no answer from the model is no question', !asks() && view.moves.length === 3, view.moves);
}

console.log('\nwhen something goes wrong');
{
  const s = world([...toCoffee, { calls: [use('acts', { item: 'mocha' })] }, { say: 'It may have gone through.' }]); s.write('x'); await until(() => s.runs.length);
  s.popups[0].show(`${COFFEE}/other`); await until(() => s.agent.visit.unresolved.length);
  check('a page swapped during a call: unknown, with where to check, and the reason', s.lines().join().startsWith('unknown| Unknown  coffee.example never said how this ended, so it may have gone through. Check there.') && /changed while Signpost was using it/.test(s.part('notice').words()) && 'doubt' in s.el.dataset, [s.lines(), s.text()]);
  s.press('Open a fresh window'); await s.is('held'); s.press('I\'ve checked'); await s.is('waiting');
  check('once they have checked it goes on, and the line stays unknown', s.lines()[0].startsWith('unknown') && !('doubt' in s.el.dataset) && s.part('notice').hidden && s.talk().at(-1) === 'agent: It may have gone through.');
}
{
  const s = world([...toCoffee, { calls: [use('order')] }, { say: 'Still here.' }]); s.write('x'); await until(() => s.runs.waiting); s.press('Stop');
  check('Stop first finds out how the last step ended', s.part('now').textContent === 'Stopping. Finding out how the last step ended.' && s.part('stop').hidden); await s.is('waiting');
  check('then says that they can go on', s.part('now').textContent === 'Stopped. Write to go on from here.'); s.write('go on'); await until(() => s.talk().length === 3);
  check('and they can', s.talk().at(-1) === 'agent: Still here.' && s.popups.length === 1);
}
for (const [reply, words] of [[{ closed: 'spent' }, /spending limit/], [{ closed: 'busy' }, /Too many requests/], [{ closed: 'full' }, /Reload the page/], [{ closed: 'constructor' }, /turned off/], [null, /Write again to try once more/]]) {
  const s = world([() => reply]); s.write('x'); await s.is('waiting');
  check(`no answer from the model (${reply?.closed ?? 'it failed'}): it says so`, words.test(s.part('now').textContent), s.part('now').textContent);
}

console.log('\nwhy there is another window');
{
  // The paint site comes up for both needs, and first only for its own.
  const PAINT = 'https://paint.example', match = (...urls) => ({ content: [{ type: 'text', text: JSON.stringify({ matches: urls.map((surface_url) => ({ surface_url, capability: { id: 'x', description: 'x' } })) }) }] });
  const s = world([{ calls: [find('a latte'), find('warm paint')] }, { calls: [go(COFFEE)] }, { calls: [go(PAINT)] }, { calls: [go(COFFEE)] }, { say: 'Which size?' }, { say: 'Sure.' }], { sites: { [PAINT]: shop([]) },
    resolver: { ready: Promise.resolve({ loaded: 2, total: 2 }), tool: { ...lookup().tool, execute: async ({ capability }) => (capability === 'a latte' ? match(COFFEE, PAINT) : match(PAINT)) } } });
  const told = [], now = s.part('now'); let is = ''; Object.defineProperty(now, 'textContent', { get: () => is, set: (v) => { is = v; told.push(v); } });
  s.write('a latte and some paint'); await s.is('waiting');
  check('a blank window is explained while the agent thinks', told[0] === 'Working out the next step. The other window is for the sites it visits.', told);
  check('each site is opened for the need that it came up for, in the agent\'s own wording', told.filter((x) => x.startsWith('Going')).join(' ') === 'Going to coffee.example for “a latte”. Going to paint.example for “warm paint”. Going to coffee.example for “a latte”.', told);
  check('while it is their turn it says what the window is, and that nothing waits there', is === 'The other window is coffee.example, opened for “a latte”. There\'s nothing to approve there right now.' && !now.hidden, is);
  s.popups[0].closed = true; await until(() => s.agent.visit.phase === 'stopped');
  check('and nothing more about it once they have closed it', now.hidden && is === '', is);
}

{
  // Two places at one site, each found for something else.
  const MENU = `${COFFEE}/menu`, ORDER = `${COFFEE}/order`, match = (surface_url) => ({ content: [{ type: 'text', text: JSON.stringify({ matches: [{ surface_url, capability: { id: 'x', description: 'x' } }] }) }] });
  const s = world([{ calls: [find('read the menu'), find('place an order')] }, { calls: [go(MENU)] }, { say: 'Which one?' }, { calls: [go(ORDER)] }, { say: 'Which size?' }], {
    resolver: { ready: Promise.resolve({ loaded: 2, total: 2 }), tool: { ...lookup().tool, execute: async ({ capability }) => match(capability === 'read the menu' ? MENU : ORDER) } } });
  const told = [], now = s.part('now'); let is = ''; Object.defineProperty(now, 'textContent', { get: () => is, set: (v) => { is = v; told.push(v); } });
  s.write('a coffee'); await s.is('waiting');
  check('the reason belongs to the very address that was opened, and not to its site', told.includes('Going to coffee.example for “read the menu”.') && /^The other window is coffee\.example, opened for “read the menu”\./.test(is), told);
  s.write('the latte'); await until(() => s.talk().at(-1) === 'agent: Which size?');
  check('and goes along when the window goes to another address there', told.includes('Going to coffee.example for “place an order”.') && /^The other window is coffee\.example, opened for “place an order”\./.test(is), told);
}

console.log('\nthe one line, from the site\'s own fields only');
{
  const call = (o, more) => ({ origin: COFFEE, tool: 'buy', sent: true, outcome: 'done', result: JSON.stringify(wrap(o)), ...more });
  const read = (o, more) => { const { state, text } = readCall(call(o, more)); return `${state}:${text}`; };
  check('only a plain true or false says whether it was done', read({ executed: true, confirmationId: 'A', summary: 'Tea' }) === 'confirmed:Tea · A' && read({ executed: 'true', summary: 'Tea' }) === 'answered:Tea' && read({ executed: false, summary: 'Tea', error: 'No milk.' }) === 'not_done:Tea · No milk.');
  check('other names and other kinds of answer claim nothing', read({ success: true, order: 7 }) === 'answered:null' && readCall({ outcome: 'done', result: 'Done! Ordered.' }).state === 'answered' && read({ executed: true, summary: { a: 1 }, confirmationId: 7 }) === 'confirmed:null');
  check('an unknown outcome stays unknown, whatever came later', read({ executed: true }, { outcome: 'unknown', late: { outcome: 'done' } }) === 'unknown:null');
  const [{ lines }] = bySite([call({ summary: 'A menu' }), call({ executed: false, summary: 'Tea', error: 'Withdrawn.' }), call({ executed: true, summary: 'Milk' }), call({ executed: false, summary: 'Cake', error: 'Nobody approved it in time.' })]);
  check('a request that wasn\'t done gives way to the next one, and what was done never does', lines.map((l) => l.text).join() === 'Milk,Cake · Nobody approved it in time.', lines);
  check('a lookup gets its answer, and a call that never went out gets no line', bySite([call({ summary: 'Ember 02' })])[0].lines[0].text === 'Ember 02' && bySite([{ origin: COFFEE, outcome: 'not_run' }]).length === 0);
}
{
  const evil = '<img src=x onerror=alert(1)>', tools = [{ name: 'odd', description: 'Odd.', inputSchema: { type: 'object' }, execute: async () => wrap(`{"summary":"${evil.replaceAll('"', '')}","id":12345678901234567890}`) }];
  const s = world([...toCoffee, { calls: [use('odd')] }], { sites: { [COFFEE]: shop([], { tools }) } }); s.write('x'); await s.is('waiting');
  check('a site\'s words are text and nothing else, and no number in them is changed', s.lines()[0].includes(evil) && !s.el.all().some((n) => n.tag === 'img') && s.text().includes('12345678901234567890'), s.lines());
}
finish();
