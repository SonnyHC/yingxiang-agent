import type { AnalysisStreamEvent, StudyReview } from '@/lib/contracts';
import { analyze, chat, getStatus } from '../bridge';

function failure(cause: unknown) {
  const error = cause as { message?: string; status?: number; code?: string; studyReview?: StudyReview } | null;
  return {
    status: error?.status && error.status >= 400 && error.status < 600 ? error.status : 503,
    body: { error: error?.message || '阅片服务连接中断，请重试。', code: error?.code, studyReview: error?.studyReview },
  };
}

// Present local IPC events in the same format consumed by the shared workbench.
export async function requestDesktop(path: string, init: RequestInit = {}): Promise<Response> {
  const signal = init.signal ?? undefined;
  signal?.throwIfAborted();
  try {
    if (path === '/api/status') return Response.json(await getStatus());
    if (typeof init.body !== 'string' || init.method !== 'POST') {
      return Response.json({ error: '桌面请求格式有误。' }, { status: 400 });
    }
    const input = JSON.parse(init.body);
    if (path === '/api/chat') return Response.json(await chat(input, { signal }));
    if (path !== '/api/analyze') return Response.json({ error: '未知的阅片操作。' }, { status: 404 });

    const operation = new AbortController();
    const abort = () => operation.abort();
    signal?.addEventListener('abort', abort, { once: true });
    let cancelled = false;
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        const encoder = new TextEncoder();
        const write = (event: AnalysisStreamEvent) => {
          if (!operation.signal.aborted) controller.enqueue(encoder.encode(JSON.stringify(event) + '\n'));
        };
        void analyze(input, {
          signal: operation.signal,
          onProgress: progress => write({ type: 'progress', progress }),
        }).then(
          analysis => write({ type: 'result', analysis }),
          cause => {
            const { status, body } = failure(cause);
            write({ type: 'error', status, ...body });
          },
        ).finally(() => {
          signal?.removeEventListener('abort', abort);
          if (!cancelled) controller.close();
        });
      },
      cancel() { cancelled = true; abort(); },
    });
    return new Response(stream, { headers: { 'Content-Type': 'application/x-ndjson' } });
  } catch (cause) {
    signal?.throwIfAborted();
    const { status, body } = failure(cause);
    return Response.json(body, { status });
  }
}
