// outcomes.js: what came of a visit, in one plain line for each thing, from the sites' own answers.
//
// Nothing here is taken from what the agent says. A line is put together only from three fields that a
// site put in its own structured answer, `executed`, `confirmationId` and `summary`, and from the outcome
// that visit.js recorded for the call. It knows no site and no tool. An answer without those fields gets
// no claim, only that the site answered. The whole answer stays available beside the line.
const LONG = 240;
const words = (v) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, LONG) : null);

/** The structured answer inside a tool's result, or null. */
export function answerIn(result) {
  try {
    const whole = JSON.parse(result), inner = whole?.content?.find((c) => typeof c?.text === 'string')?.text;
    const said = inner === undefined ? whole : JSON.parse(inner);
    return said !== null && typeof said === 'object' && !Array.isArray(said) ? said : null;
  } catch { return null; }
}

/**
 * How one call stands: { state, text }
 *   open       sent, and not answered yet
 *   confirmed  the site says that it was done
 *   not_done   the site says that it was not
 *   unknown    nothing shows how it ended, so it may have been done. A late answer doesn't change that
 *   answered   the site answered, and doesn't say that anything was done
 *   not_run    it never reached the site's tool
 */
export function readCall({ outcome, result }) {
  if (!outcome) return { state: 'open', text: null };
  if (outcome === 'unknown') return { state: 'unknown', text: null };
  if (outcome === 'not_run') return { state: 'not_run', text: null };
  const said = answerIn(result) ?? {};
  const line = (...parts) => parts.map(words).filter(Boolean).join(' · ') || null;
  if (said.executed === true) return { state: 'confirmed', text: line(said.summary, said.confirmationId) };
  if (said.executed === false) return { state: 'not_done', text: line(said.summary, said.error) };
  return { state: 'answered', text: line(said.summary) };
}

/**
 * The calls of a conversation, by site and in order: [{ origin, calls, lines: [{ state, text }] }].
 * Whatever was confirmed, is unknown or is still open has its line. Something that wasn't done has one until the
 * same tool is asked again there, because a changed request takes the place of the one before it. A site
 * with none of these says what it last answered, or only that it did.
 */
export function bySite(calls) {
  const sites = new Map();
  for (const call of calls) {
    if (!call.sent || call.outcome === 'not_run') continue;
    if (!sites.has(call.origin)) sites.set(call.origin, []);
    sites.get(call.origin).push(call);
  }
  return [...sites].map(([origin, own]) => {
    const read = own.map((call) => ({ tool: call.tool, ...readCall(call) }));
    const lines = read.filter(({ state, tool }, i) => ['confirmed', 'unknown', 'open'].includes(state)
      || (state === 'not_done' && !read.slice(i + 1).some((later) => later.tool === tool)));
    const last = lines.length ? null : read.findLast((r) => r.state === 'answered' && r.text) ?? { state: 'answered', text: null };
    return { origin, calls: own, lines: (last ? [last] : lines).map(({ state, text }) => ({ state, text })) };
  });
}
