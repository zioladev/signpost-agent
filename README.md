# Signpost

**Where can this be done?** Signpost answers that, and only that.

A browser agent asks for one capability at a time, say "order a coffee", and gets back the sites that say they offer it. The agent decides what it needs and in what order. The sites decide what happens and whether it is allowed. Signpost keeps no journey, session or plan.

This is the rebuilt version. The original, as entered in the WebMCP Challenge in September 2026, is at [zioladev/signpost](https://github.com/zioladev/signpost), tagged `webmcp-challenge-2026`.

Live at [signpost.ziola.dev](https://signpost.ziola.dev). Everything there is a demonstration: nothing is bought, booked or paid for.

## The lookup

```text
resolve_surface({ capability })
```

One tool, made in `resolver.js`. The landing page registers it with the browser's WebMCP where there is one, and code on the page can call the same object in any browser.

It matches the request against each site's own declaration (`agent-capabilities.json`) with plain word and typo matching: no embeddings, no model. It returns candidates only, with no scores, and remembers nothing between calls. The site list is configured in `provider-sources.cjs`, and `api/declaration.js` fetches only those declarations.

## The three sites

| Site | Does | Kind |
|---|---|---|
| deckhouse.coffee | orders a drink | needs the visitor's approval |
| chairandcomb.studio | books a haircut | needs the visitor's approval |
| hexregistry.dev | lists palettes, checks and matches paint colors | read-only |

Each is a separate site with its own code under [`reference-providers/`](reference-providers/). A consequential tool shows its exact terms on its own page and waits for a press there. It runs only on those terms, once. If anything changed in between, it refuses.

## The agent

When it's switched on, the landing page has a conversation with a model (Claude Haiku 5.5). The model picks each step. The page only carries it out, under rules it enforces whatever the model says:

- It goes only to sites the lookup returned in this conversation.
- It calls only tools the page in the window offers right now, with arguments that fit that tool's own schema (`check-args.js`). Nothing is renamed, dropped or filled in.
- Approval stays with each site, on its own page. Signpost never sees it.
- A call whose outcome is unknown is never sent again. Everything pauses until the site's own late answer arrives or the visitor says they've checked.
- What a site says reaches the model marked as the site's words, not instructions.

The sites open in one window (`visit.js`). Each call is tied to that window's current page, and anything unexpected stops the work until the visitor presses to go on. Sites talk to it through `reference-providers/kit/bridge.js`, so nothing needs installing.

Each outcome line comes from the site's own answer (`outcomes.js`), not from the model: confirmed, not done, answered, or unknown.

The server side is `api/agent.js`. It stays off unless the deployment switches it on, caps what one request can cost, and logs none of what anyone wrote.

## Evidence

Each step is recorded on a public log, viewable at `/dashboard.html`: which kind of step, where, and how it came out. A visitor's words and the terms of an order stay in their browser. An approval and an execution are recorded as separate facts, because one isn't proof of the other.

The collector trusts the browser's `Origin` header, so this is a record, not a cryptographic proof.

## Limits

- Tested in Chrome, Edge and Firefox. Safari and phones are unverified.
- The model sees what each site returns and writes the next call, so one site's answer can reach another. Keep real personal details out of it.
- A reload forgets the conversation. Nothing of it is stored.

## Running the tests

```bash
npm test                  # Signpost
cd reference-providers && npm install && npm test   # the three sites
```

## License

Apache 2.0. `@zioladev/execution-control` is vendored under `reference-providers/vendor/`. `check-args.js` is adapted from `@zioladev/interop-runtime`.

---

[a ziola project](https://ziola.dev)
