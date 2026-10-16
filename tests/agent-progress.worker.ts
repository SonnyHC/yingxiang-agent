import { POST as analyzePost } from '../app/api/analyze/route';
import { acquire } from '../lib/server';

// Only used by the offline Miniflare runner. It intercepts every outbound
// destination and supplies fake bindings; production never imports this entry.
const state = { incomingAborted: false, outboundAborted: false, outboundCalls: 0 };
const nativeFetch = globalThis.fetch;
globalThis.fetch = (url, init) => {
  state.outboundCalls++;
  init?.signal?.addEventListener('abort', () => { state.outboundAborted = true; }, { once: true });
  return nativeFetch(url, init);
};
function controlled(request: Request) {
  const headers = new Headers(request.headers); headers.set('cf-connecting-ip', 'offline-native-cancel');
  return new Request(request, { headers, signal: request.signal });
}
const worker = {
  async fetch(request: Request) {
    if (new URL(request.url).pathname === '/state') {
      let first: (() => void) | undefined; let second: (() => void) | undefined; let permitsFree = false;
      try { if (!state.incomingAborted || !state.outboundAborted) throw new Error("Not aborted yet"); first = acquire(controlled(request)); second = acquire(controlled(request)); permitsFree = true; }
      catch { /* Returned as a failed assertion, not hidden. */ }
      finally { first?.(); second?.(); }
      return Response.json({ ...state, permitsFree });
    }
    request.signal.addEventListener('abort', () => { state.incomingAborted = true; }, { once: true });
    return analyzePost(request);
  },
};

export default worker;
