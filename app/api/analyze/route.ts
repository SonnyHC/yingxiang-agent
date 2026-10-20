import { analyzeSchema, validateDemoInput, validateLiveInput } from '@/lib/validation';
import { demoAnalysis } from '@/lib/demo';
import { runAgent } from '@/lib/agent';
import { acquire, config, json, readBody, safeError } from '@/lib/server';
import { StudyReviewError } from '@/lib/study-review';
import { abortable, abortError, cancellationResponse, operation } from '@/lib/analysis-operation';
import type { Analysis, AnalysisProgress, AnalysisStreamEvent } from '@/lib/contracts';
import { requireApiSession } from '@/lib/auth-server';

function wantsStream(request: Request) {
  return (request.headers.get('accept') || '').split(',').some(value => {
    const [type, ...parameters] = value.trim().toLowerCase().split(';');
    const quality = parameters.map(part => part.trim()).find(part => part.startsWith('q='));
    return type.trim() === 'application/x-ndjson' && (!quality || Number(quality.slice(2)) > 0);
  });
}

export async function POST(request: Request) {
  const denied = await requireApiSession(request);
  if (denied) return denied;
  const scope = operation(request.signal);
  let release: (() => void) | undefined;
  const releasePermit = () => { const current = release; release = undefined; current?.(); };
  scope.signal.addEventListener('abort', releasePermit, { once: true });
  const cleanup = () => { releasePermit(); scope.signal.removeEventListener('abort', releasePermit); scope.dispose(); };
  const execute = async (onProgress?: (progress: AnalysisProgress) => void): Promise<{ analysis: Analysis } | { error: string; code?: string; studyReview?: StudyReviewError['studyReview']; status: number }> => {
    try {
      if (scope.signal.aborted) throw abortError(scope.signal);
      const parsed = analyzeSchema.safeParse(await abortable(readBody(request), scope.signal));
      if (!parsed.success) return { error: '输入字段格式有误，请核对检查部位、侧别、图片数量与体位。', status: 400 };
      const input = parsed.data;
      if (input.mode === 'demo') {
        validateDemoInput(input);
        return { analysis: demoAnalysis(input.caseId || 'quality') };
      }
      validateLiveInput(input);
      const c = config();
      if (!c.configured) return { error: c.reason || '模型配置尚未完成。', status: 503 };
      if (scope.signal.aborted) throw abortError(scope.signal);
      release = acquire(request);
      return { analysis: await runAgent(input, c, fetch, { signal: scope.signal, onProgress }) };
    } catch (error) {
      if (error instanceof StudyReviewError) return { ...error.response(), status: error.status };
      const cancelled = cancellationResponse(error);
      return { ...(cancelled || { error: safeError(error) }), status: cancelled?.code === 'ANALYSIS_TIMEOUT' ? 504 : cancelled ? 499 : 400 };
    } finally { cleanup(); }
  };
  if (!wantsStream(request)) {
    const result = await execute();
    if ('analysis' in result) return json(result.analysis);
    const { status, ...body } = result;
    return json(body, status);
  }

  let closed = false;
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      const emit = (event: AnalysisStreamEvent) => { if (!closed) controller.enqueue(encoder.encode(JSON.stringify(event) + '\n')); };
      void execute(progress => emit({ type: 'progress', progress })).then(result => {
        if ('analysis' in result) emit({ type: 'result', analysis: result.analysis });
        else emit({ type: 'error', error: result.error, ...(result.code ? { code: result.code } : {}), ...(result.studyReview ? { studyReview: result.studyReview } : {}) });
      }).catch(() => {
        // Unexpected stream/serialization failures still get one safe terminal
        // event when a consumer exists. No provider/body content is logged.
        emit({ type: 'error', error: '处理结果时发生错误，本次未生成可用报告。' });
      }).finally(() => {
        if (!closed) { closed = true; controller.close(); }
      });
    },
    cancel() { closed = true; scope.cancel(); cleanup(); },
  });
  return new Response(body, { headers: { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
}
