// Local preview of the actual page and API handlers. Extra sources must be
// configured by the operator; no URL query parameter can add a provider.
import http from 'node:http';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
const require = createRequire(import.meta.url);
const providers = require('./api/providers.js');
const declaration = require('./api/declaration.js');
const files = new Map([
  ['/', ['index.html', 'text/html']], ['/index.html', ['index.html', 'text/html']],
  ['/retrieve.js', ['retrieve.js', 'text/javascript']],
  ['/resolver.js', ['resolver.js', 'text/javascript']],
  ['/agent.js', ['agent.js', 'text/javascript']], ['/check-args.js', ['check-args.js', 'text/javascript']],
  ['/agent-panel.js', ['agent-panel.js', 'text/javascript']],
  ['/outcomes.js', ['outcomes.js', 'text/javascript']], ['/ask-model.js', ['ask-model.js', 'text/javascript']],
  ['/as-written.js', ['as-written.js', 'text/javascript']],
  ['/agent-panel.css', ['agent-panel.css', 'text/css']],
  ['/visit.js', ['visit.js', 'text/javascript']], ['/visit-notice.js', ['visit-notice.js', 'text/javascript']],
  ['/standby.html', ['standby.html', 'text/html']],
  ['/about.html', ['about.html', 'text/html']],
  ['/dashboard.html', ['dashboard.html', 'text/html']],
  ['/dashboard-logic.js', ['dashboard-logic.js', 'text/javascript']],
]);

export function createPreviewServer() {
  return http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    res.status = (code) => { res.statusCode = code; return res; };
    res.json = (value) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(value)); };
    res.send = (value) => res.end(value);
    req.query = Object.fromEntries(url.searchParams);
    try {
      if (url.pathname === '/api/providers') return providers(req, res);
      if (url.pathname === '/api/declaration') return await declaration(req, res);
      // Local preview does not write to the deployed evidence collector.
      if (url.pathname === '/api/evidence') {
        res.statusCode = 204; res.end(); return;
      }
      const file = files.get(url.pathname);
      if (!file) { res.status(404).json({ error: 'Not found' }); return; }
      res.setHeader('content-type', file[1]);
      res.end(await readFile(new URL(file[0], import.meta.url)));
    } catch { if (!res.headersSent) res.status(500).json({ error: 'Preview request failed' }); else res.end(); }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.PORT || 3200);
  const server = createPreviewServer();
  server.listen(port, '127.0.0.1', () => console.log(`Signpost preview: http://127.0.0.1:${port}`));
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => server.close());
}
