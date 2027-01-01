// Signpost evidence collector — provider-participating, browser-originated evidence.
//
// APPEND-ONLY AT THE API SURFACE: POST appends one event; GET reads the log for the
// dashboard. There is no update/delete endpoint. (This is not cryptographic
// immutability — an operator with store access can still edit Redis directly.)
//
// PERSISTENCE: Upstash Redis via its HTTP REST API — zero npm dependencies, just
// fetch. Env vars are read robustly across the common Vercel/Upstash namings.
//
// PROVENANCE: each record is stamped with the browser-set `Origin` header (a page's
// JS cannot forge it cross-origin) and the origin is allowlisted. This is
// provider-participating, browser-originated evidence attributed by Origin — it is
// NOT application-authenticated provider evidence (a non-browser caller could still
// spoof Origin), and we do not claim otherwise.

// The exact origins that may add events. Each site is served from its bare address, and its www
// address only redirects there, so no page of theirs has a www origin. The browser writes the
// Origin header, and a page can't forge another site's.
const ALLOWED_ORIGINS = new Set([
  'https://deckhouse.coffee',      // commerce provider (gated, emits evidence)
  'https://chairandcomb.studio',   // booking provider  (gated, emits evidence)
  'https://signpost.ziola.dev',    // discovery-plane events from Signpost itself
  // note: hexregistry.dev (read-only) emits no evidence, so it needs no entry.
]);
const originAllowed = (origin) => ALLOWED_ORIGINS.has(origin);

const LIST_KEY = 'signpost:evidence';
const MAX_RETURN = 500;

function redisEnv() {
  const url =
    process.env.UPSTASH_REDIS_REST_URL ||
    process.env.KV_REST_API_URL ||
    process.env.REDIS_REST_API_URL ||
    '';
  const token =
    process.env.UPSTASH_REDIS_REST_TOKEN ||
    process.env.KV_REST_API_TOKEN ||
    process.env.REDIS_REST_API_TOKEN ||
    '';
  return { url: url.replace(/\/$/, ''), token };
}

// PRIVACY: this log is public, so it holds which step happened, where, and how it came
// out. What a visitor asked for, the terms of an order or booking and its number stay in
// the visitor's own browser. Only the fields below are ever stored or returned, and only
// in the shapes below: anything else is dropped, on the way in and on the way out, so
// events stored before this rule are trimmed too when they are read. The stored rows
// themselves are never changed here.
const WORD = /^[a-z][a-z0-9_]{0,63}$/;
const REASON = new RegExp('^(' + [
  'no human authorization for these terms',
  'authorization [a-z]+',
  'previous authorization already used \\(single-use\\)',
  'material divergence at execution',
  'authority returned an unrecognized disposition',
  'authority_error',
].join('|') + ')$');
const FIELDS = {
  kind: WORD, tool: WORD, action: WORD, disposition: WORD, verdict: WORD, plane: WORD,
  provider: /^[a-z0-9.-]{1,253}(:\d{1,5})?$/,
  surface_url: /^https:\/\/[a-z0-9.-]{1,253}\/?$/,
  ts: /^\d{4}-\d\d-\d\dT[\d:.]{8,16}Z$/,
  t: /^\d\d:\d\d:\d\d\.\d{3}$/,
  origin: /^https:\/\/[a-z0-9.-]{1,253}$/,
  received_at: /^\d{4}-\d\d-\d\dT[\d:.]{8,16}Z$/,
};
// `detail` is free text on the page, so each kind says which part of it is public.
const HIT = String.raw`[a-z0-9_.-]{1,80}@[a-z0-9.:-]{1,253}(?:=[\d.]{1,12})?`;
const DETAIL = {
  declaration_loaded: /^(https:\/\/[a-z0-9.-]{1,253}\/[\w./-]{0,200} → \d+ capability\(ies\))$/,
  index_built: /^(\d+ capability\(ies\) from \d+ provider\(s\))$/,
  declarations_check: /^(\d+\/\d+ loaded — (?:ok|warn|bad)|provider source list unavailable — bad)$/,
  // Only where it pointed. Older rows have the visitor's words in front of the last arrow.
  resolve_surface_called: new RegExp(`→ (${HIT}(?:, ${HIT})*|\\(none\\))$`),
};

function publicEvent(event) {
  const out = {};
  for (const [field, shape] of Object.entries(FIELDS)) {
    if (typeof event[field] === 'string' && shape.test(event[field])) out[field] = event[field];
  }
  const reason = typeof event.reason === 'string' ? event.reason.split(':')[0] : '';
  if (REASON.test(reason)) out.reason = reason;
  const detail = Object.hasOwn(DETAIL, out.kind) && typeof event.detail === 'string' && DETAIL[out.kind].exec(event.detail);
  if (detail) out.detail = out.kind === 'resolve_surface_called' ? '→ ' + detail[1].replace(/=[\d.]+/g, '') : detail[1];
  return out;
}

// One stored row, as the public log shows it.
function readRow(row) {
  try { return publicEvent(JSON.parse(row)); } catch { return { malformed: true }; }
}

// Read the raw request body off the stream. Providers may post evidence as a
// CORS simple request with content-type text/plain. Some runtimes don't populate
// req.body for text/plain, so we fall back to draining the stream ourselves.
// When the runtime has already consumed the stream to build req.body, this
// drains to empty and we use req.body instead. The body is capped so an
// oversized request cannot exhaust memory.
function readRawBody(req) {
  return new Promise((resolve) => {
    try {
      let data = '';
      req.on('data', (chunk) => { data += chunk; if (data.length > 1_000_000) req.destroy(); });
      req.on('end', () => resolve(data));
      req.on('error', () => resolve(''));
    } catch { resolve(''); }
  });
}

// Parse the event body regardless of how (or whether) the runtime pre-parsed it:
// an already-parsed object, a pre-read string, or the raw stream — in that order.
async function parseEvent(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  let raw = typeof req.body === 'string' ? req.body : '';
  if (!raw) raw = await readRawBody(req);
  try { return JSON.parse(raw || '{}'); } catch { return null; }
}

// Upstash REST: POST the command array to the REST URL with a Bearer token.
async function redisCmd(cmd) {
  const { url, token } = redisEnv();
  if (!url || !token) throw new Error('redis env not configured (need *_REST_API_URL and *_REST_API_TOKEN)');
  const res = await fetch(url, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify(cmd),
  });
  if (!res.ok) throw new Error('redis HTTP ' + res.status);
  const data = await res.json();
  if (data && data.error) throw new Error('redis: ' + data.error);
  return data ? data.result : undefined;
}

module.exports = async function handler(req, res) {
  const origin = req.headers.origin || '';
  if (originAllowed(origin)) res.setHeader('Access-Control-Allow-Origin', origin);
  res.setHeader('Vary', 'Origin');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'content-type');
  if (req.method === 'OPTIONS') { res.status(204).end(); return; }

  try {
    if (req.method === 'POST') {
      // Provenance guard (not authentication): only allowlisted browser origins append.
      if (!originAllowed(origin)) {
        res.status(403).json({ error: 'origin not allowlisted', origin });
        return;
      }
      const body = await parseEvent(req);
      if (!body || typeof body.kind !== 'string' || !WORD.test(body.kind)) {
        res.status(400).json({ error: 'event needs a string `kind`: lowercase letters, digits and _' });
        return;
      }
      const record = publicEvent({ ...body, origin, received_at: new Date().toISOString() });
      await redisCmd(['RPUSH', LIST_KEY, JSON.stringify(record)]);
      res.status(202).json({ ok: true });
      return;
    }

    if (req.method === 'GET') {
      const raw = await redisCmd(['LRANGE', LIST_KEY, String(-MAX_RETURN), '-1']);
      const events = (Array.isArray(raw) ? raw : []).map(readRow);
      res.setHeader('Access-Control-Allow-Origin', '*'); // dashboard read is public/same-origin
      res.status(200).json({ count: events.length, events });
      return;
    }

    res.status(405).json({ error: 'method not allowed' });
  } catch (err) {
    res.status(500).json({ error: String((err && err.message) || err) });
  }
};

// Exported so that anything reading stored rows uses the same rule as the public log.
module.exports.readRow = readRow;
module.exports.redisCmd = redisCmd;
module.exports.LIST_KEY = LIST_KEY;
