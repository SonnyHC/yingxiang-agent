/** Request-scoped cancellation. Never expose caller/provider abort reasons. */
export function abortError(signal: AbortSignal) {
  return signal.reason instanceof Error && signal.reason.name === 'TimeoutError'
    ? new DOMException('模型请求超时，本次未生成结果，请稍后重试。', 'TimeoutError')
    : new DOMException('请求已取消，本次未生成结果。', 'AbortError');
}

export function abortable<T>(pending: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const abort = () => reject(abortError(signal));
    if (signal.aborted) abort();
    else signal.addEventListener('abort', abort, { once: true });
    pending.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
  });
}

export function operation(parent?: AbortSignal, timeoutMs?: number) {
  const controller = new AbortController();
  const abort = () => controller.abort(parent ? abortError(parent) : new DOMException('请求已取消', 'AbortError'));
  if (parent?.aborted) abort();
  else parent?.addEventListener('abort', abort, { once: true });
  const timer = timeoutMs === undefined ? undefined : setTimeout(() => controller.abort(new DOMException('模型请求超时', 'TimeoutError')), timeoutMs);
  return {
    signal: controller.signal,
    cancel: () => controller.abort(new DOMException('请求已取消', 'AbortError')),
    dispose: () => { clearTimeout(timer); parent?.removeEventListener('abort', abort); },
  };
}

export function cancellationResponse(error: unknown) {
  if (error instanceof Error && error.name === 'AbortError') return { error: '请求已取消，本次未生成结果。', code: 'REQUEST_CANCELLED' };
  if (error instanceof Error && error.name === 'TimeoutError') return { error: '模型请求超时，本次未生成结果，请稍后重试。', code: 'ANALYSIS_TIMEOUT' };
}
