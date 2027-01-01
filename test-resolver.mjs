// Signpost's lookup as Signpost's own page uses it: the same tool, with or without WebMCP.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createResolver } from './resolver.js';

const fixture = (name) => JSON.parse(readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url), 'utf8'));
const SITES = { 'https://deckhouse.coffee/agent-capabilities.json': fixture('deckhouse'), 'https://chairandcomb.studio/agent-capabilities.json': fixture('chairandcomb'), 'https://hexregistry.dev/agent-capabilities.json': fixture('hexregistry') };
const answer = (body, ok = true) => ({ ok, status: ok ? 200 : 502, json: async () => structuredClone(body) });
// `sites` maps each listed declaration address to what it answers; null is a site that can't be read.
const network = (sites, asked = []) => async (url) => {
  asked.push(url);
  if (url === '/api/providers') return answer({ declaration_urls: Object.keys(sites) });
  const body = sites[new URL(url, 'https://signpost.example').searchParams.get('url')];
  return body ? answer(body) : answer({}, false);
};
const read = (result) => JSON.parse(result.content[0].text).matches;
const top = async (tool, capability) => read(await tool.execute({ capability }))[0]?.surface_url;

test('it answers with no WebMCP in sight', async () => {
  assert.equal(globalThis.document?.modelContext, undefined);
  const { ready, tool } = createResolver({ fetch: network(SITES) });
  assert.equal(await top(tool, 'order a coffee'), 'https://deckhouse.coffee');
  assert.equal(await top(tool, 'book a haircut'), 'https://chairandcomb.studio');
  assert.equal(await top(tool, 'check a hex color'), 'https://hexregistry.dev');
  assert.deepEqual(await ready, { loaded: 3, total: 3 });
});

test('it gives candidates only', async () => {
  const [match] = read(await createResolver({ fetch: network(SITES) }).tool.execute({ capability: 'order a coffee' }));
  assert.deepEqual(Object.keys(match).sort(), ['capability', 'surface_url']);
  assert.deepEqual(Object.keys(match.capability).sort(), ['description', 'id']);
});

test('a question asked early waits for the declarations', async () => {
  let open; const gate = new Promise((r) => { open = r; }); const go = network(SITES);
  const { tool } = createResolver({ fetch: async (url) => { await gate; return go(url); } });
  let settled = false; const asked = top(tool, 'order a coffee').then((v) => { settled = true; return v; });
  await new Promise((r) => setTimeout(r, 20)); assert.equal(settled, false);
  open(); assert.equal(await asked, 'https://deckhouse.coffee');
});

test('a site that is newly listed is found, with nothing else changed', async () => {
  const more = { ...SITES, 'https://plants.example/agent-capabilities.json': { surface_url: 'https://plants.example', capabilities: [{ id: 'identify_plant', description: 'Identify a plant from a description of its leaves.' }] } };
  assert.equal(await top(createResolver({ fetch: network(more) }).tool, 'identify a plant'), 'https://plants.example');
});

test('no question leaves a trace on the next, and none goes to the network', async () => {
  const asked = []; const { ready, tool } = createResolver({ fetch: network(SITES, asked) }); await ready;
  const before = asked.length; const first = await tool.execute({ capability: 'order a coffee' });
  await tool.execute({ capability: 'book a haircut' }); await tool.execute({}); await tool.execute();
  assert.deepEqual(await tool.execute({ capability: 'order a coffee' }), first);
  assert.equal(asked.length, before);
});

test('"nothing declares this" can be told from "the sites could not be read"', async () => {
  const one = createResolver({ fetch: network({ ...SITES, 'https://deckhouse.coffee/agent-capabilities.json': null }) });
  assert.deepEqual(await one.ready, { loaded: 2, total: 3 });
  assert.equal(await top(one.tool, 'book a haircut'), 'https://chairandcomb.studio');
  const none = createResolver({ fetch: network(Object.fromEntries(Object.keys(SITES).map((k) => [k, null]))) });
  assert.deepEqual(await none.ready, { loaded: 0, total: 3 });
  assert.deepEqual(read(await none.tool.execute({ capability: 'order a coffee' })), []);
  const dark = createResolver({ fetch: async () => { throw new Error('offline'); } });
  assert.deepEqual(await dark.ready, { loaded: 0, total: null });
  assert.deepEqual(read(await dark.tool.execute({ capability: 'order a coffee' })), []);
});

test('what was asked goes to the private detail and never to the shared one', async () => {
  const lines = []; const { tool } = createResolver({ fetch: network(SITES), log: (...line) => lines.push(line) });
  await tool.execute({ capability: 'order a coffee for Marguerite' });
  const [, detail, shared] = lines.find(([kind]) => kind === 'resolve_surface_called');
  assert.match(detail, /Marguerite/); assert.doesNotMatch(shared, /marguerite|coffee for/i); assert.match(shared, /^→ order_item@deckhouse\.coffee/);
});

// index.html's own script, run as it is, with only its import address made absolute.
async function page(modelContext) {
  const [, script] = readFileSync(new URL('./index.html', import.meta.url), 'utf8').match(/<script type="module">([\s\S]*?)<\/script>/);
  const dir = mkdtempSync(join(tmpdir(), 'signpost-')); const file = join(dir, 'page.mjs'); const posted = [];
  writeFileSync(file, script.replace("'./resolver.js'", JSON.stringify(new URL('./resolver.js', import.meta.url).href)));
  const kept = { fetch: globalThis.fetch, info: console.info }; const go = network(SITES);
  Object.assign(globalThis, { window: globalThis, document: { referrer: '', modelContext }, localStorage: { getItem: () => null, setItem() {} } });
  globalThis.fetch = async (url, options) => { if (url === '/api/evidence') { posted.push(JSON.parse(options.body)); return answer({}); } return go(url); };
  console.info = () => {};
  try { await import(pathToFileURL(file)); for (let i = 0; i < 100 && !globalThis.__signpostReady; i += 1) await new Promise((r) => setTimeout(r, 5)); return { posted, ready: globalThis.__signpostReady, log: globalThis.__signpostLog() }; }
  finally {
    globalThis.fetch = kept.fetch; console.info = kept.info; rmSync(dir, { recursive: true });
    for (const name of ['window', 'document', 'localStorage', '__signpostReady', '__signpostLog', '__signpostCopyLog']) delete globalThis[name];
  }
}

test('the page registers that same tool where the browser has WebMCP', async () => {
  const registered = []; const { ready, log } = await page({ registerTool: (tool) => registered.push(tool) });
  assert.equal(ready, true); assert.match(log, /tool_registered resolve_surface/);
  assert.deepEqual(registered.map((t) => t.name), ['resolve_surface']);
  const { execute, ...told } = registered[0]; const { execute: own, ...mine } = createResolver({ fetch: network(SITES) }).tool;
  assert.deepEqual(told, mine); assert.equal(await top(registered[0], 'order a coffee'), 'https://deckhouse.coffee');
});

test('the page gets the lookup ready where the browser has none', async () => {
  const { ready, posted, log } = await page(undefined);
  assert.equal(ready, true); assert.match(log, /webmcp_absent/);
  assert.deepEqual(posted.map((p) => p.kind), ['declaration_loaded', 'declaration_loaded', 'declaration_loaded', 'index_built', 'declarations_check']);
});
