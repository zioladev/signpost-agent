// Whether Signpost's own page puts up the agent. This runs index.html's own script, with only its import
// addresses made absolute, against the real panel, the real words and a stand-in for the page and the network.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { BRIEF, DISCLOSURE } from './ask-model.js';
import { browser, check, finish, place, PRESS, until, wait } from './test-world.mjs';

const html = readFileSync('index.html', 'utf8');
const [, script] = html.match(/<script type="module">([\s\S]*?)<\/script>/);
const dir = mkdtempSync(join(tmpdir(), 'signpost-')); let n = 0;
const { info, error } = console;

// `agent` answers GET /api/agent, or throws. `style` false is a style sheet that can't be read.
async function page(agent, { style = true, model } = {}) {
  const el = place(), w = browser({}), root = { dataset: {} }, asked = [], loaded = [], said = [];
  el.hidden = true;
  Object.assign(globalThis, {
    window: w.self, localStorage: { getItem: () => null, setItem() {} },
    document: {
      referrer: '', documentElement: root, getElementById: (id) => (id === 'agent' ? el : null), createElement: () => ({}),
      head: { append(link) { loaded.push(link.href); setTimeout(() => (style ? link.onload() : link.onerror(new Error('no style sheet')))); } },
    },
  });
  globalThis.fetch = async (url, o = {}) => {
    asked.push([o.method ?? 'GET', url, o]);
    if (url === '/api/agent') return o.method === 'POST' ? model(JSON.parse(o.body)) : agent();
    if (url === '/api/providers') return { ok: true, json: async () => ({ declaration_urls: [] }) };
    return { ok: true, json: async () => ({}) };
  };
  globalThis.loaded = (name) => { loaded.push(name); };
  console.info = () => {}; console.error = (...a) => said.push(a.join(' '));
  const file = join(dir, `page-${n += 1}.mjs`);
  writeFileSync(file, script.replace(/(from |import\()'\.\/([\w-]+\.js)'/g, (_, how, name) => `${how}${how === 'import(' ? `(loaded('${name}'), ` : ''}${JSON.stringify(new URL(`./${name}`, import.meta.url).href)}${how === 'import(' ? ')' : ''}`));
  await import(pathToFileURL(file)); await until(() => w.self.__signpostReady); await wait(60);
  console.info = info; console.error = error;
  return { el, root, asked, loaded, said, popups: w.popups, up: () => root.dataset.agent === 'on' && !el.hidden };
}
const yes = (body, ok = true) => async () => ({ ok, status: ok ? 200 : 403, json: async () => { if (body === undefined) throw new SyntaxError('not JSON'); return body; } });

console.log('\nthe page stays as it is until the agent\'s address says that it is on');
for (const [what, agent] of [
  ['says that it is off', yes({ on: false })], ['says anything but a plain yes', yes({ on: 'yes' })], ['refuses, as the firewall would', yes(undefined, false)],
  ['refuses, even with a yes in it', yes({ on: true }, false)], ['answers with something else', yes(undefined)], ['can\'t be reached', async () => { throw new TypeError('offline'); }],
]) {
  const p = await page(agent);
  check(`when it ${what}`, !p.up() && p.el.hidden && p.el.children.length === 0 && !('agent' in p.root.dataset) && p.loaded.length === 0, [p.loaded, p.said]);
  check('  and it was asked once, with nothing sent', p.asked.filter(([, url]) => url === '/api/agent').length === 1 && p.asked.every(([how, url]) => how === 'GET' || url === '/api/evidence'));
}
check('the place is there, hidden, on the page as it was', /<section id="agent" hidden><\/section>/.test(html));
check('and the page keeps its opening words and all three providers when it is on', !/\[data-agent\][^{]*\{[^}]*display:none/.test(html.replace('[data-agent] .availability{display:none}', '')) && html.indexOf('One request. Many sites.') < html.indexOf('id="agent"') && ['deckhouse.coffee', 'chairandcomb.studio', 'hexregistry.dev'].every((h) => html.indexOf(`href="https://${h}`) < html.indexOf('id="agent"')));

console.log('\nand puts the conversation up when it is');
{
  const turns = [];
  const p = await page(yes({ on: true }), { model: async (turn) => { turns.push(turn); return { ok: true, json: async () => ({ say: 'Nothing to do.', calls: [] }) }; } });
  check('the conversation comes up in its place, with its own look', p.up() && p.el.className === 'conversation' && p.loaded.join() === 'agent-panel.js,ask-model.js,./agent-panel.css', [p.loaded, p.said]);
  const all = p.el.all(), at = (x) => all.indexOf(x), box = all.find((e) => e.tag === 'input');
  const told = [BRIEF, DISCLOSURE].map((words) => all.find((e) => e.textContent === words)), send = p.el.button('Send');
  check('whose model it is, and where the words go, stands right under the box before anything is sent', at(box) < at(send) && at(send) < at(told[0]) && at(told[0]) < at(told[1]) && told.every((e) => !e.hidden) && !p.el.all().find((e) => e.dataset.part === 'privacy').hidden);
  check('nothing has gone to the model, and no window is open', turns.length === 0 && p.popups.length === 0);
  check('no link leads to a place that visitors can\'t open', !all.some((e) => /github\.com/.test(e.href ?? '')));
  box.value = 'a coffee'; send.listeners.click(PRESS); await until(() => p.el.dataset.state === 'waiting');
  check('a press asks the model through that same address, in the page\'s own tool', turns.length === 1 && turns[0].request === 'a coffee' && turns[0].tools[0].name === 'resolve_surface' && p.el.words().includes('Nothing to do.'), turns);
}
{
  const p = await page(yes({ on: true }), { style: false });
  check('if a part of it can\'t be read, the page stays as it was, and the console says so', !p.up() && p.el.hidden && !('agent' in p.root.dataset) && p.said.some((s) => /couldn't be put up/.test(s)), p.said);
}
rmSync(dir, { recursive: true });
finish();
