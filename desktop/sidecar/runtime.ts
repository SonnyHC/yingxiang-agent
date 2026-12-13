import { runAgent, runChat } from '../../lib/agent';
import { cancellationResponse } from '../../lib/analysis-operation';
import type { AnalysisProgress, ServiceStatus } from '../../lib/contracts';
import { demoAnalysis, demoReply } from '../../lib/demo';
import { ModelRequestError } from '../../lib/model-request-error';
import { officialBaseUrl, type PipelineConfig } from '../../lib/providers';
import { StudyReviewError } from '../../lib/study-review';
import { analyzeSchema, chatSchema, physicianDraftError, validateDemoInput } from '../../lib/validation';

// These identifiers select a role in the local orchestration pipeline. The relay
// constructs a fresh request and never transmits the agent's Authorization header.
export const gateway = 'https://yuepian-desktop-api.sunhaochen0524.chatgpt.site';
const pipeline: PipelineConfig = {
  configured: true, pipeline: 'dual', model: 'qwen3.8-max → deepseek-flash',
  vision: { provider: 'qwen', model: 'qwen3.8-max', baseUrl: officialBaseUrl('qwen'), apiKey: '', configured: true, imageInput: true, thinking: false },
  review: { provider: 'deepseek', model: 'deepseek-flash', baseUrl: officialBaseUrl('deepseek'), apiKey: '', configured: true, imageInput: true, thinking: true },
};

export async function execute(method: string, input: unknown, onProgress: (p: AnalysisProgress) => void, send = fetch, signal?: AbortSignal) {
  if (method === 'status') {
    const timeout = AbortSignal.timeout(12_000);
    const response = await send(gateway + '/v1/status', { redirect: 'error', signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
    if (!response.ok) throw new Error('赞助模型服务暂时未连接，请稍后重试。');
    const data = await response.json() as ServiceStatus;
    if (typeof data.configured !== 'boolean' || data.pipeline !== 'dual' || !Array.isArray(data.models)
      || !Array.isArray(data.dataRecipients) || !data.models.some(m => m.role === 'vision' && m.model === pipeline.vision.model && m.imageInput)
      || !data.models.some(m => m.role === 'review' && m.model === pipeline.review!.model && m.imageInput)) throw new Error('赞助模型配置与此版本不匹配。');
    return data;
  }

  const relay: typeof fetch = async (endpoint, init) => {
    const role = String(endpoint) === pipeline.vision.baseUrl + '/chat/completions' ? 'vision'
      : String(endpoint) === pipeline.review!.baseUrl + '/chat/completions' ? 'review' : undefined;
    if (!role || !init || init.method !== 'POST' || typeof init.body !== 'string') throw new Error('未知的模型请求。');
    return send(gateway + '/v1/chat/completions?role=' + role, {
      method: 'POST', redirect: 'error', headers: { 'Content-Type': 'application/json' },
      body: init.body, signal: init.signal,
    });
  };
  if (method === 'analyze') {
    const parsed = analyzeSchema.safeParse(input);
    if (!parsed.success) throw new Error(physicianDraftError(parsed.error) || '输入格式有误，请核对部位、图片和体位。');
    if (parsed.data.mode === 'demo') { validateDemoInput(parsed.data); return demoAnalysis(parsed.data.caseId || 'quality'); }
    return runAgent(parsed.data, pipeline, relay, { onProgress, signal });
  }
  if (method === 'chat') {
    const parsed = chatSchema.safeParse(input);
    if (!parsed.success) throw new Error(physicianDraftError(parsed.error) || (parsed.error.issues.some(issue => issue.path[0] === 'region')
      ? '圈选区域与当前影像不匹配，请重新圈选。' : '请核对对话格式并填写本轮问题。'));
    if (parsed.data.messages.at(-1)?.role !== 'user') throw new Error('请核对对话格式并填写本轮问题。');
    if (parsed.data.mode === 'demo') {
      validateDemoInput(parsed.data);
      return { reply: demoReply(parsed.data.caseId || 'quality', parsed.data.messages.at(-1)!.content), mode: 'demo', model: '预设教学流程（未调用模型）', usesImage: false };
    }
    return runChat(parsed.data, pipeline, relay, { signal });
  }
  throw new Error('未知的桌面操作。');
}

export function errorBody(error: unknown) {
  if (error instanceof StudyReviewError) return { ...error.response(), status: error.status };
  if (error instanceof ModelRequestError) return { error: error.message, code: error.code, status: error.status };
  const cancellation = cancellationResponse(error);
  if (cancellation) return { ...cancellation, status: cancellation.code === 'ANALYSIS_TIMEOUT' ? 504 : 499 };
  return { status: 400, error: error instanceof Error && error.message !== 'fetch failed' ? error.message : '无法连接赞助模型服务，请检查网络或稍后重试。' };
}
