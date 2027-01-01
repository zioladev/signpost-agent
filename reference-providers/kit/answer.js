// kit/answer.js — added December 2026, after the challenge. Shared, identical across the gated
// providers.
//
// How a consequential tool says what came of it, in fields that any consumer can read without
// knowing this provider:
//   executed         true only when the gate ran the mutation, and false when it did not
//   confirmationId   this provider's own number for what was done, only when it was
//   summary          the terms in one line, written here by the provider that holds them
//   error            in words, why nothing was done
// They go beside the provider's own fields, and say nothing that those don't.
const WHY = {
  authorization_timeout: 'Nobody approved it in time.',
  authorization_cancelled: 'The request was withdrawn before it was approved.',
};

export function answerOf(outcome, summary) {
  return outcome.executed
    ? { executed: true, confirmationId: String(outcome.result.id), summary }
    : { executed: false, summary, error: WHY[outcome.reason] ?? `The shop didn't allow it: ${outcome.reason ?? 'no reason given'}.` };
}

export default { answerOf };
