// kit/await-authorization.js — CHALLENGE-PERIOD work. Shared by the gated providers
// that opt into AWAIT/RESUME. Browser-oriented, but degrades cleanly in Node.
//
// Produces the `waitFor(candidate)` the execution gate parks on. It resolves with the
// FIRST of:
//   'authorized' — a matching authorization signal arrived, or a post-setup
//                  authority recheck found an existing allow disposition;
//   'timeout'    — nothing arrived within timeoutMs (fail-closed backstop);
//   'cancelled'  — the call was abandoned: its AbortSignal fired, the page was left, or
//                  an internal execution:authorize-cancel arrived.
//
// It NEVER executes anything and NEVER consumes: resolving 'authorized' only tells the
// gate "an authorization may be available — go try to claim it." The gate's single-use
// authority.claim() is the execution decision. So a lost race here is harmless; the
// loser simply fails to claim.
//
// LOST-WAKEUP SAFETY: the authorization can be minted immediately before or during
// waiter setup. We register the event listener FIRST, then recheck authority state
// with evaluate() — so we catch an already-present authorization instead of waiting
// forever for an event that already fired.
import { AUTHORIZED_EVENT, CANCEL_EVENT, ENDED_EVENT } from './authorize-events.js';

const keyOf = (d) => (d?.provider_id ?? d?.provider ?? '') + '::' + (d?.action ?? d?.tool ?? '') + '::' + (d?.request_id ?? '');

export function makeBrowserWaiter({ authority, timeoutMs = 90000 } = {}) {
  return function waitFor(candidate, { signal } = {}) {
    const k = keyOf(candidate);

    return new Promise((resolve) => {
      let settled = false;
      const finish = (outcome) => {
        if (settled) return;
        settled = true;
        cleanup();
        if (outcome !== 'authorized') endRequest(outcome);
        resolve(outcome);
      };
      // The authority enforces the end. The event only tells the panel.
      const endRequest = (outcome) => {
        if (authority?.end?.(candidate?.request_id) === false) return; // already used
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent(ENDED_EVENT, { detail: { request_id: candidate?.request_id, outcome } }));
        }
      };

      const onAuthorized = (e) => {
        if (keyOf(e?.detail) === k) authorized();
      };
      const onCancel = (e) => {
        if (keyOf(e?.detail) === k) finish('cancelled');
      };
      // Still listening after the press, because the claim comes a moment later.
      const onAbort = () => (settled ? endRequest('cancelled') : finish('cancelled'));
      // By the clock as well, because a sleeping computer or a hidden tab fires timers late.
      const deadline = Date.now() + timeoutMs;
      const authorized = () => finish(Date.now() < deadline ? 'authorized' : 'timeout');
      const timer = setTimeout(() => finish('timeout'), timeoutMs);

      function cleanup() {
        clearTimeout(timer);
        if (typeof window !== 'undefined') {
          window.removeEventListener(AUTHORIZED_EVENT, onAuthorized);
          window.removeEventListener(CANCEL_EVENT, onCancel);
        }
      }

      // 1) Register listeners FIRST.
      if (typeof window !== 'undefined') {
        window.addEventListener(AUTHORIZED_EVENT, onAuthorized);
        window.addEventListener(CANCEL_EVENT, onCancel);
        // Chrome can keep a page it left and show it again, but nobody waits for the call by then.
        window.addEventListener('pagehide', onAbort, { once: true });
      }

      if (signal) {
        if (signal.aborted) return finish('cancelled');
        signal.addEventListener?.('abort', onAbort, { once: true });
      }

      // 2) THEN recheck authority state. If a matching authorization already exists,
      // evaluate() reports 'allow' and we resolve now rather than depending on an
      // event we may have registered too late to hear.
      Promise.resolve()
        .then(() => (
          typeof authority?.evaluate === 'function'
            ? authority.evaluate(candidate)
            : 'indeterminate'
        ))
        .then((d) => {
          if (d === 'allow') authorized();
        })
        .catch(() => {});
    });
  };
}

export default { makeBrowserWaiter };
