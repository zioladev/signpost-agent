// providers/readonly/provider.js — the read-only reference provider's WebMCP surface.
//
// This provider has no execution control by design: its capabilities are pure
// inspections. It imports no authority, execution gate, or execution-control package.
// The execution-control seam is therefore absent from this read-only provider.
//
// Reader's map:
//   DECLARATION          → ./agent-capabilities.json (origin root)
//   WEBMCP REGISTRATION  → registerTools() at the bottom
//   (no material terms, authority, gate, mutation, or execution evidence — by design)
import { registerTools, wrap } from './kit/webmcp.js';
import { openBridge } from './kit/bridge.js';

const PROVIDER_ID = (location.host || 'readonly').toLowerCase();

// A tiny static dataset to inspect. Nothing here mutates.
const PALETTES = {
  harbor: ['#0b1f2a', '#123b4f', '#2e6c86', '#7fb0c4'],
  ember:  ['#2a0d09', '#8b3a1f', '#d98a4a', '#f0c88b'],
};

// The same colors in words. The hex values above stay the only record of what is on the wall.
const WORDS = {
  '#0b1f2a': 'deep navy, almost black, cool', '#123b4f': 'dark ocean blue, deep teal, cool',
  '#2e6c86': 'harbor blue, mid blue, cool', '#7fb0c4': 'pale sky blue, light, cool',
  '#2a0d09': 'oxblood brown, almost black, warm', '#8b3a1f': 'terracotta, fired clay, red brown, warm',
  '#d98a4a': 'burnt orange, ochre, amber, warm', '#f0c88b': 'pale sand, light gold, cream, warm',
};
const WALL = Object.entries(PALETTES).flatMap(([palette, tokens]) => tokens.map((hex, i) => ({
  name: `${palette[0].toUpperCase()}${palette.slice(1)} ${String(i + 1).padStart(2, '0')}`, palette, hex, words: WORDS[hex],
})));
const wordsOf = (text) => new Set(String(text ?? '').toLowerCase().match(/[a-z]+/g) ?? []);

const norm = (h) => {
  const s = String(h || '').trim().toLowerCase();
  return s.startsWith('#') ? s : '#' + s;
};

const tools = [
  {
    name: 'list_palettes',
    description: 'List palette names and their hex tokens. Read-only.',
    inputSchema: { type: 'object', properties: {} },
    async execute() {
      return wrap({ provider: PROVIDER_ID, demo: true, palettes: PALETTES });
    },
  },

  {
    name: 'match_color',
    description:
      'Find colors on the wall by describing them in words, such as "warm terracotta". Read-only. Returns ' +
      'the closest ones by shared words, best first, or the whole wall when no word fits.',
    inputSchema: {
      type: 'object',
      properties: { description: { type: 'string', description: 'The color in words: shade, name or warmth.' } },
      required: ['description'],
    },
    async execute({ description }) {
      const asked = wordsOf(description);
      const fit = WALL.map((color) => ({ color, shared: [...wordsOf(color.words)].filter((w) => asked.has(w)).length }))
        .filter((x) => x.shared).sort((a, b) => b.shared - a.shared);
      if (!fit.length) return wrap({ provider: PROVIDER_ID, matched: false, summary: 'No color on the wall fits those words.', colors: WALL });
      const [{ color: best }] = fit;
      return wrap({ provider: PROVIDER_ID, matched: true, summary: `${best.name} · ${best.hex} · ${best.words}`, colors: fit.map((x) => x.color) });
    },
  },

  {
    name: 'check_palette',
    description:
      'Check whether a hex color is present in a named palette. A READ-ONLY inspection — nothing ' +
      'changes, and no authorization is involved (execution control does not apply to this read).',
    inputSchema: {
      type: 'object',
      properties: {
        palette: { type: 'string', enum: Object.keys(PALETTES) },
        hex: { type: 'string', description: 'e.g. #FF0000' },
      },
      required: ['palette', 'hex'],
    },
    async execute({ palette, hex }) {
      const tokens = PALETTES[palette];
      if (!tokens) {
        return wrap({ error: 'unknown palette', palettes: Object.keys(PALETTES) });
      }

      const h = norm(hex);
      const present = tokens.map(norm).includes(h);

      return wrap({
        provider: PROVIDER_ID,
        palette,
        hex: h,
        present,
        tokens,
        note: 'read-only — no execution-control gate; nothing mutates',
      });
    },
  },
];

await registerTools(tools, { onLog: (k) => console.info('[readonly]', k) });

// The sites that may ask this page to run its tools through a window they opened.
openBridge({ origins: ['https://signpost.ziola.dev'] });
