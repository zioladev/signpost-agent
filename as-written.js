// as-written.js: sets out a site's answer to be read, without changing anything that the site wrote.
//
// JSON.parse followed by JSON.stringify would not do. It rounds a whole number past 2^53, writes
// 1.0 as 1 and 1e3 as 1000, keeps only the last of two values under one name, and moves names that
// look like numbers to the front. So parsing only says here whether a text is JSON. What is shown is
// the text itself, with new space between its values and every value's own characters.

const PIECE = /"[^"\\]*(?:\\.[^"\\]*)*"|[{}[\],:]|[^\s"{}[\],:]+/g; // of a text that is known to be JSON
const DEEP = 100; // levels, from where indenting would make more space than text

/** A JSON object or list, indented. Any other text comes back as it is. */
export function layOut(text) {
  try { const v = JSON.parse(text); if (v === null || typeof v !== 'object') return text; } catch { return text; }
  const out = [];
  let level = 0, before = '';
  const line = () => out.push('\n', '  '.repeat(level));
  for (const [piece] of text.matchAll(PIECE)) {
    if (piece === '}' || piece === ']') {
      level -= 1;
      if (before !== '{' && before !== '[') line();
    } else if (before === '{' || before === '[' || before === ',') line();
    out.push(piece);
    if (piece === ':') out.push(' ');
    if ((piece === '{' || piece === '[') && (level += 1) > DEEP) return text;
    before = piece;
  }
  return out.join('');
}

/**
 * An answer as it is shown. WebMCP's usual wrapping, a list of texts, is taken off when it holds
 * those texts and nothing else. With anything beside them, like a mark that it is an error or a
 * second value under the same name, all of it is shown.
 */
export function readable(answer) {
  const texts = unwrapped(answer);
  return texts ? texts.map(layOut).join('\n') : layOut(answer);
}

function unwrapped(answer) {
  let whole;
  try { whole = JSON.parse(answer); } catch { return null; }
  const list = whole?.content;
  if (!Array.isArray(list) || !list.length) return null;
  if (!list.every((c) => typeof c?.text === 'string' && Object.keys(c).every((k) => k === 'text' || (k === 'type' && c.type === 'text')))) return null;
  // Anything beside the list has a name, and parsing drops all but the last value under one name.
  // So the names and texts are counted in the answer itself.
  const there = answer.match(PIECE).filter((piece) => piece[0] === '"').length;
  return there === 1 + list.reduce((n, c) => n + 2 * Object.keys(c).length, 0) ? list.map((c) => c.text) : null;
}
