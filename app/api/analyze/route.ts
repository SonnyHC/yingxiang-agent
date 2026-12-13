import { resolvePublicExamples } from '@/lib/resolve-public-examples';
import { analyzeSchema, physicianDraftError, validateDemoInput, validateLiveInput } from '@/lib/validation';
import { demoAnalysis } from '@/lib/demo';
import { runAgent } from '@/lib/agent';
import { acquire, analysisApiError, config, json, readBody } from '@/lib/server';
import { StudyReviewError } from '@/lib/study-review';
import { abortable, abortError, operation } from '@/lib/analysis-operation';
import type { Analysis, AnalysisProgress, AnalysisStreamEvent } from '@/lib/contracts';

export const maxDuration = 300;

function wantsStream(request: Request) {
  return (request.headers.get('accept') || '').split(',').some(value => {
    const [type, ...parameters] = value.trim().toLowerCase().split(';');
    const quality = parameters.map(part => part.trim()).find(part => part.startsWith('q='));
    return type.trim() === 'application/x-ndjson' && (!quality || Number(quality.slice(2)) > 0);
  });
}

export async function POST(request: Request) {
  // Return a terminal event while the production function can still flush the stream.
  const scope = operation(request.signal, process.env.VERCEL === '1' ? (maxDuration - 15) * 1000 : undefined);
  const startedAt = performance.now();
  const clientId = request.headers.get('x-analysis-id') ?? '';
  const requestId = /^[0-9a-f]{16}$/.test(clientId) ? clientId : undefined;
  if (requestId) console.info('ANALYSIS_RECEIVED', JSON.stringify({ requestId }));
  let lastStage: AnalysisProgress['stage'] | 'request' = 'request';
  let release: (() => void) | undefined;
  const releasePermit = () => { const current = release; release = undefined; current?.(); };
  scope.signal.addEventListener('abort', releasePermit, { once: true });
  const cleanup = () => { releasePermit(); scope.signal.removeEventListener('abort', releasePermit); scope.dispose(); };
  const execute = async (onProgress?: (progress: AnalysisProgress) => void): Promise<{ analysis: Analysis } | { error: string; code?: string; studyReview?: StudyReviewError['studyReview']; status: number }> => {
    try {
      if (scope.signal.aborted) throw abortError(scope.signal);
      const parsed = analyzeSchema.safeParse(resolvePublicExamples(await abortable(readBody(request), scope.signal)));
      if (!parsed.success) return { error: physicianDraftError(parsed.error) || '输入字段格式有误，请核对检查部位、侧别、图片数量与体位。', status: 400 };
      const input = parsed.data;
      if (input.mode === 'demo') {
        validateDemoInput(input);
        return { analysis: demoAnalysis(input.caseId || 'quality') };
      }
      validateLiveInput(input);
      const c = config();
      if (!c.configured) return { error: c.reason || '模型配置尚未完成。', code: 'MODEL_NOT_CONFIGURED', status: 503 };
      if (scope.signal.aborted) throw abortError(scope.signal);
      release = acquire(request);
      return { analysis: await runAgent(input, c, fetch, { signal: scope.signal, onProgress(progress) {
        lastStage = progress.stage;
        onProgress?.(progress);
      } }) };
    } catch (error) {
      if (error instanceof StudyReviewError) return { ...error.response(), status: error.status };
      return analysisApiError(error);
    } finally { cleanup(); }
  };
  const run = (onProgress?: (progress: AnalysisProgress) => void) => execute(onProgress).then(result => {
    const failed = 'error' in result;
    console.info('ANALYSIS_TERMINAL', JSON.stringify({
      status: failed ? result.status : 200, code: failed ? result.code ?? 'ANALYSIS_STEP_FAILED' : 'COMPLETE',
      requestId, stage: lastStage, elapsedMs: Math.round(performance.now() - startedAt),
    }));
    return result;
  });
  if (!wantsStream(request)) {
    const result = await run();
    if ('analysis' in result) return json(result.analysis);
    const { status, ...body } = result;
    return json(body, status);
  }

  let closed = false;
  let heartbeat: ReturnType<typeof setInterval> | undefined;
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      const emit = (event: AnalysisStreamEvent) => { if (!closed) controller.enqueue(encoder.encode(JSON.stringify(event) + '\n')); };
      // A space is legal before the next JSON object. It keeps an idle response
      // moving without inventing progress or changing the NDJSON event protocol.
      const keepAlive = () => { if (!closed) controller.enqueue(encoder.encode(' ')); };
      heartbeat = setInterval(keepAlive, 5_000);
      keepAlive();
      void run(progress => emit({ type: 'progress', progress })).then(result => {
        if ('analysis' in result) emit({ type: 'result', analysis: result.analysis });
        else emit({ type: 'error', ...result });
      }).catch(() => {
        // Unexpected stream/serialization failures still get one safe terminal
        // event when a consumer exists. No provider/body content is logged.
        emit({ type: 'error', status: 500, code: 'ANALYSIS_INTERNAL_ERROR', error: '服务在整理结果时出错，请重试本次分析。' });
      }).finally(() => {
        clearInterval(heartbeat);
        if (!closed) { closed = true; controller.close(); }
      });
    },
    cancel() { closed = true; clearInterval(heartbeat); scope.cancel(); cleanup(); },
  });
  return new Response(body, { headers: { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store, no-transform', 'X-Content-Type-Options': 'nosniff', 'X-Accel-Buffering': 'no' } });
}
