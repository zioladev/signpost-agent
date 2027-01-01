// ask-model.js: the model that agent.js asks, when it is the one behind Signpost's own address.
// index.html loads it only when that address says that it is on: see api/agent.js.
//
// The rules that agent.js hands over stay here, because the server has its own copy and wouldn't
// take the page's. Nothing is tried twice, since each try can cost money.

// The way that api/agent.js reaches the model, and what the page has to tell a visitor about it before
// anything is sent. A change of route changes both files, and test-agent-endpoint.mjs holds them together.
export const ROUTE = 'anthropic';

// What the collector keeps of a visit is in api/evidence.js.
const LAST = 'The public evidence page shows which kind of step happened at which site, without your words. Please leave out personal details.';
const TOLD = {
  // As Anthropic's own pages had it on December 27, 2026: the longest that they say, not the shortest.
  anthropic: 'What you write, and what the sites answer along the way, go through Signpost\'s server to Claude Haiku 5.5, a model made by Anthropic, which picks each step. '
    + 'Signpost\'s server doesn\'t keep your words or the sites\' answers. '
    + `Anthropic says it deletes them within 30 days, with exceptions such as text that its safety checks flag, which it may keep for up to 2 years. ${LAST}`,
  gateway: 'What you write, and what the sites answer along the way, go through Signpost\'s server and Vercel AI Gateway to Claude Haiku 5.5, a model made by Anthropic, which picks each step. '
    + 'Signpost\'s server doesn\'t keep your words or the sites\' answers. '
    + `They go only to a provider that has agreed with Vercel to keep none of them and not to train on them. ${LAST}`,
};
export const DISCLOSURE = TOLD[ROUTE];
// The part that a visitor needs before the first press, in one line. The rest opens under it.
export const BRIEF = 'The agent is Claude Haiku 5.5, a model made by Anthropic. This is a demonstration: nothing is really bought or booked, so please leave out personal details.';

const CLOSED = ['spent', 'off', 'busy', 'full'];

export function modelAt(address = '/api/agent', { fetch: get = (...a) => fetch(...a) } = {}) {
  return async ({ request, today, messages, tools }, { signal } = {}) => {
    const res = await get(address, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ request, today, messages, tools }), signal });
    const said = await res.json().catch(() => null);
    if (res.ok) return said;
    // The firewall's own refusal has no words of ours in it, only the status.
    const why = res.status === 429 ? 'busy' : said?.error;
    return CLOSED.includes(why) ? { closed: why } : null;
  };
}
