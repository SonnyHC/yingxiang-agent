import { resolvePublicExamples } from '@/lib/resolve-public-examples';
import { chatSchema, physicianDraftError, validateDemoInput, validateLiveInput } from '@/lib/validation';
import { demoReply } from '@/lib/demo';
import { runChat } from '@/lib/agent';
import { acquire, analysisApiError, config, json, readBody } from '@/lib/server';
import { StudyReviewError } from '@/lib/study-review';
import { abortable, abortError, operation } from '@/lib/analysis-operation';
export async function POST(request: Request) {
  const scope = operation(request.signal);
  let release: (() => void) | undefined;
  const releasePermit = () => { const current = release; release = undefined; current?.(); };
  scope.signal.addEventListener('abort', releasePermit, { once: true });
  try {
    if (scope.signal.aborted) throw abortError(scope.signal);
    const parsed = chatSchema.safeParse(resolvePublicExamples(await abortable(readBody(request), scope.signal)));
    if (!parsed.success) return json({ error: physicianDraftError(parsed.error) || (parsed.error.issues.some(issue => issue.path[0] === 'region')
      ? '圈选区域与当前影像不匹配，请重新圈选。' : '对话格式有误，单次最多保留 16 条消息，每条不超过 6000 字。') }, 400);
    const input = parsed.data;
    if (input.messages.at(-1)?.role !== 'user') return json({ error: '请填写本轮问题。' }, 400);
    if (input.mode === 'demo') {
      validateDemoInput(input);
      return json({ reply: demoReply(input.caseId || 'quality', input.messages.at(-1)!.content), mode: 'demo', model: '预设教学流程（未调用模型）', usesImage: false });
    }
    validateLiveInput(input);
    const c = config();
    if (!c.configured) return json({ error: c.reason, code: 'MODEL_NOT_CONFIGURED' }, 503);
    if (scope.signal.aborted) throw abortError(scope.signal);
    release = acquire(request);
    return json(await runChat(input, c, fetch, { signal: scope.signal }));
  } catch (error) {
    if (error instanceof StudyReviewError) return json(error.response(), error.status);
    const { status, ...body } = analysisApiError(error);
    console.info('CHAT_FAILURE', JSON.stringify({ status, code: body.code ?? 'CHAT_STEP_FAILED' }));
    return json(body, status);
  } finally { releasePermit(); scope.signal.removeEventListener('abort', releasePermit); scope.dispose(); }
}
