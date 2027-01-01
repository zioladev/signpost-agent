// test/public-evidence.mjs — what a consequential provider sends to the public evidence log.
//
// Runs the real gate and authority through every way an attempt can end, and captures what
// leaves the page. Then hands it to the real collector, to see that it keeps the reasons.
//
// Run: node test/public-evidence.mjs
import { createRequire } from 'node:module';
import { createAuthority } from '../kit/authority.js';
import { guardExecution } from '../kit/execution-gate.js';
import { tally } from '../../dashboard-logic.js';

let pass = 0;
const failures = [];
const check = (name, condition, extra) => {
  if (condition) pass++;
  else failures.push(name);
  console.log(condition ? '  ✓' : '  ✗', name, condition ? '' : `— ${extra}`);
};

const sent = [];
const kept = {};
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { sendBeacon: (url, blob) => { sent.push(blob); return true; } } });
globalThis.localStorage = { getItem: (k) => kept[k] ?? null, setItem: (k, v) => { kept[k] = v; } };
console.info = () => {};
const { emitEvidence, setEvidenceContext } = await import('../kit/evidence.js');
setEvidenceContext({ surface_url: 'https://chairandcomb.studio', lsKey: 'log' });

const terms = { service: 'haircut', date: '2027-01-08', time: '10:00', stylist: 'ana', total_cents: 4500 };
const attempt = async (setup, given = terms, clock = {}) => {
  const authority = createAuthority({ now: () => Date.now() + (clock.late || 0) });
  const candidate = { request_id: 'r1', provider: 'chairandcomb.studio', tool: 'book_appointment', arguments: { material_terms: given }, effect: 'state-changing' };
  await setup(authority, candidate);
  return guardExecution({ candidate, authority, emit: emitEvidence, mutate: async () => ({ id: 'BK-1234' }) });
};
const authorize = (authority) => authority.authorize({ provider_id: 'chairandcomb.studio', action: 'book_appointment', material_terms: terms, request_id: 'r1' });

console.log('What reaches the public evidence log\n====================================');
await attempt(authorize);
await attempt(async () => {});
await attempt(authorize, { ...terms, time: '11:00' });
await attempt(async (a, c) => { await authorize(a); await a.claim(c); });
const clock = {};
await attempt(async (a) => { await authorize(a); clock.late = 6 * 60 * 1000; }, terms, clock);
await guardExecution({ candidate: { provider: 'chairandcomb.studio', tool: 'book_appointment', arguments: { material_terms: terms } }, authority: { evaluate: async () => { throw new Error('ana is away'); } }, emit: emitEvidence, mutate: async () => ({}) });

const bodies = await Promise.all(sent.map((b) => b.text()));
const events = bodies.map((b) => JSON.parse(b));
const local = JSON.parse(kept.log);
check('every step is reported', events.length === local.length && events.length > 12, events.length);
check('no terms, changed values, order numbers or error text leave the page', !/haircut|2027-01-08|10:00"|11:00|ana|4500|BK-/.test(bodies.map((b) => b.replace(/"ts":"[^"]*"/, '')).join()), bodies.join('\n'));
check("the visitor's own browser still keeps the full record", local.some((e) => e.material_terms?.stylist === 'ana') && local.some((e) => e.result_ref === 'BK-1234'));
check('the dashboard counts the same', JSON.stringify(tally(events)) === JSON.stringify(tally(local)), JSON.stringify([tally(events), tally(local)]));

process.env.UPSTASH_REDIS_REST_URL = 'https://mock.local';
process.env.UPSTASH_REDIS_REST_TOKEN = 'x';
const rows = [];
globalThis.fetch = async (url, { body }) => { const [op, , row] = JSON.parse(body); if (op === 'RPUSH') rows.push(JSON.parse(row)); return { ok: true, json: async () => ({ result: rows.length }) }; };
const collect = createRequire(import.meta.url)('../../api/evidence.js');
for (const body of bodies) {
  const res = { setHeader() {}, status() { return this; }, json() { return this; }, end() {} };
  await collect({ method: 'POST', headers: { origin: 'https://chairandcomb.studio' }, body }, res);
}
check('the collector keeps every step', rows.map((r) => r.kind).join() === events.map((e) => e.kind).join(), rows.length);
check('and every reason that the gate and the authority give', rows.every((r, i) => r.reason === events[i].reason) && new Set(rows.map((r) => r.reason).filter(Boolean)).size === 5, JSON.stringify([...new Set(events.map((e) => e.reason))]));

console.log(`\n${failures.length ? '✗ FAILURES' : '✓ ALL PASS'} — ${pass} passed, ${failures.length} failed.`);
process.exit(failures.length ? 1 : 0);
