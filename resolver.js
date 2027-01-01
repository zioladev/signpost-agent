// Signpost's one lookup, as an ordinary object: `resolve_surface({ capability })`.
//
// index.html registers it with the browser's WebMCP where there is one. Code on Signpost's own
// page can call the same object's execute() in any browser, so there is one lookup and not two.
// It stays stateless: nothing about a request is kept, and nothing is known of a journey.
import { buildIndex, resolve, toPublicContract, isProviderDeclaration } from './retrieve.js';

// The same deployment-configured source list also bounds the declaration proxy. Only URLs are
// configured; meaning and transport are declared by the providers. A provider that can't be read
// is logged and skipped.
async function loadDeclarations(log, fetch) {
  const sourceResponse = await fetch('/api/providers', { cache: 'no-store' });
  if (!sourceResponse.ok) throw new Error('Provider source list HTTP ' + sourceResponse.status);
  const { declaration_urls: urls } = await sourceResponse.json();
  if (!Array.isArray(urls) || !urls.every((url) => typeof url === 'string')) throw new Error('Malformed provider source list');
  const declarations = [];
  await Promise.all(urls.map(async (url) => {
    try {
      const res = await fetch('/api/declaration?url=' + encodeURIComponent(url), { method: 'GET', cache: 'no-store' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const decl = await res.json();
      if (!isProviderDeclaration(decl)) {
        throw new Error('malformed declaration or unsupported transport');
      }
      declarations.push(decl);
      log('declaration_loaded', `${url} → ${decl.capabilities.length} capability(ies)`);
    } catch (err) {
      log('declaration_load_failed', `${url} — ${(err && err.message) || err}`);
    }
  }));
  return { declarations, total: urls.length };
}

// `ready` settles when the declarations are in, with how many of the listed ones could be read.
// A caller needs that to tell "no site declares this" from "the sites could not be read".
export function createResolver({ log = () => {}, fetch = globalThis.fetch.bind(globalThis) } = {}) {
  let index = buildIndex([]);
  const ready = loadDeclarations(log, fetch).then(({ declarations, total }) => {
    index = buildIndex(declarations);
    const loaded = declarations.length;
    log('index_built', `${index.entries.length} capability(ies) from ${loaded} provider(s)`);
    log('declarations_check', `${loaded}/${total} loaded — ${loaded === total ? 'ok' : loaded === 0 ? 'bad' : 'warn'}`);
    return { loaded, total };
  }).catch((err) => {
    log('declaration_load_failed', String(err.message || err));
    log('declarations_check', 'provider source list unavailable — bad');
    return { loaded: 0, total: null };
  });

  const tool = {
    name: 'resolve_surface',
    description:
      'Find which provider surface can perform ONE capability you need, described in your own words. ' +
      'Input: { capability: "<a single capability need, e.g. order a coffee or book a haircut>" }. ' +
      'Returns candidates with { surface_url, capability } and an optional transport. ' +
      'Missing transport or "webmcp" means navigate to the surface and discover its native tools. ' +
      'Transport "mcp-streamable-http" means surface_url is an MCP endpoint: use an MCP client in your host ' +
      'to connect and discover its tools; browser navigation alone does not connect it. ' +
      'If your host cannot connect, report that limitation. This resolver is STATELESS and ' +
      'JOURNEY-BLIND: it does not know your overall objective, does not track progress, order, or history, ' +
      'and cannot tell you what to do next. Call it once per capability need. You own the plan and the ' +
      'sequencing; Signpost only points to where a single capability can be performed.',
    inputSchema: {
      type: 'object',
      properties: {
        capability: {
          type: 'string',
          description: 'A single capability need, in natural language. Not the whole objective — one thing you want to do.',
        },
      },
      required: ['capability'],
      additionalProperties: false,
    },
    async execute(args) {
      await ready;
      const capability = args && typeof args.capability === 'string' ? args.capability : '';
      // Pure, stateless retrieval; diagnostic result carries score + token hits.
      const diag = resolve(index, capability);
      // PUBLIC contract projection — candidates only, no score/hits/query echo.
      const publicResult = toPublicContract(diag);
      const topDiag = diag.matches.map((m) => `${m.capability.id}@${new URL(m.surface_url).host}=${m.score}`).join(', ') || '(none)';
      log('resolve_surface_called', `q=${JSON.stringify(capability)} tokens=[${diag.query_tokens.join(' ')}] → ${topDiag}`,
        '→ ' + (diag.matches.map((m) => `${m.capability.id}@${new URL(m.surface_url).host}`).join(', ') || '(none)'));
      return { content: [{ type: 'text', text: JSON.stringify(publicResult, null, 2) }] };
    },
  };
  return { ready, tool };
}
