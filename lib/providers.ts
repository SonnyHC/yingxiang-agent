import type { ServiceStatus } from './contracts';

export type Provider = 'deepseek' | 'qwen';
export type ProviderConfig = { provider: Provider; model: string; apiKey: string; baseUrl: string; imageInput: boolean; thinking: boolean; configured: boolean; reason?: string };
export type PipelineConfig = { pipeline: 'single' | 'dual'; vision: ProviderConfig; review?: ProviderConfig; code: string; configured: boolean; reason?: string; model: string };
export type Environment = Partial<Record<'MODEL_PIPELINE' | 'VISION_PROVIDER' | 'VISION_MODEL' | 'VISION_API_KEY' | 'VISION_BASE_URL' | 'REVIEW_PROVIDER' | 'REVIEW_MODEL' | 'REVIEW_API_KEY' | 'REVIEW_BASE_URL' | 'REVIEW_IMAGE_INPUT' | 'REVIEW_THINKING' | 'DEEPSEEK_API_KEY' | 'DEEPSEEK_MODEL' | 'DASHSCOPE_API_KEY' | 'REVIEW_ACCESS_CODE', string>>;
export const providerLabel = (provider: Provider) => provider === 'deepseek' ? 'DeepSeek' : '阿里云百炼（通义千问）';

export function officialBaseUrl(provider: Provider, value?: string): string {
  const fallback = provider === 'deepseek' ? 'https://api.deepseek.com' : 'https://dashscope.aliyuncs.com/compatible-mode/v1';
  let url: URL;
  try { url = new URL(value || fallback); } catch { throw new Error('模型 API 地址配置无效，请使用服务商官方 HTTPS 地址。'); }
  const path = url.pathname.replace(/\/$/, '');
  const qwenHost = ['dashscope.aliyuncs.com', 'dashscope-intl.aliyuncs.com', 'dashscope-us.aliyuncs.com'].includes(url.hostname)
    || /^[a-z0-9-]+\.(cn-beijing|cn-hongkong|ap-southeast-1|ap-northeast-1|us-east-1)\.maas\.aliyuncs\.com$/.test(url.hostname);
  const allowed = provider === 'deepseek' ? url.hostname === 'api.deepseek.com' && ['', '/v1'].includes(path) : qwenHost && path === '/compatible-mode/v1';
  if (url.protocol !== 'https:' || url.port || url.username || url.password || url.search || url.hash || !allowed) throw new Error('模型 API 地址配置无效，仅允许匹配服务商的官方 HTTPS 接口。');
  return url.origin + path;
}

function roleConfig(e: Environment, role: 'VISION' | 'REVIEW'): ProviderConfig {
  const rawProvider = (e[`${role}_PROVIDER`]?.trim() || 'deepseek').toLowerCase();
  const provider: Provider = rawProvider === 'qwen' ? 'qwen' : 'deepseek';
  const imageRaw = e.REVIEW_IMAGE_INPUT?.trim();
  const thinkingRaw = e.REVIEW_THINKING?.trim();
  const imageInput = role === 'VISION' || imageRaw !== 'false';
  const thinking = role === 'REVIEW' && thinkingRaw === 'true';
  const model = e[`${role}_MODEL`]?.trim() || (provider === 'deepseek' ? e.DEEPSEEK_MODEL?.trim() || 'deepseek-flash' : 'qwen3.8-max');
  // Provider-level keys are never reused across vendors or copied from the other role.
  const apiKey = e[`${role}_API_KEY`]?.trim() || (provider === 'deepseek' ? e.DEEPSEEK_API_KEY?.trim() : e.DASHSCOPE_API_KEY?.trim()) || '';
  const result: ProviderConfig = { provider, model, apiKey, baseUrl: '', imageInput, thinking, configured: false };
  if (!['deepseek', 'qwen'].includes(rawProvider)) result.reason = `${role} 服务商配置无效，当前支持 deepseek 或 qwen。`;
  else if (!/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,99}$/.test(model)) result.reason = `${role} 模型名称配置无效。`;
  else if (role === 'REVIEW' && ((imageRaw && !['true', 'false'].includes(imageRaw)) || (thinkingRaw && !['true', 'false'].includes(thinkingRaw)))) result.reason = '复核图像与思考开关必须填写 true 或 false。';
  else if (provider === 'qwen' && thinking) result.reason = '当前千问复核的必要工具流程需将 REVIEW_THINKING 设为 false；开启思考可选择 DeepSeek 复核。';
  else if (imageInput && provider === 'deepseek' && model !== 'deepseek-flash') result.reason = `${role} 图像输入当前要求 DeepSeek deepseek-flash。`;
  else if (provider === 'deepseek' && !['deepseek-flash', 'deepseek-v4-pro'].includes(model)) result.reason = `${role} 当前支持的 DeepSeek 模型为 deepseek-flash 或仅用于文字复核的 deepseek-v4-pro。`;
  else if (imageInput && provider === 'qwen' && !['qwen3.8-max', 'qwen3.8-max-0902'].includes(model) && !/^qwen.*-vl(?:-|$)/i.test(model)) result.reason = `${role} 图像输入需要 Qwen3.8-Max 或 Qwen-VL 模型；当前默认 qwen3.8-max。`;
  try { result.baseUrl = officialBaseUrl(provider, e[`${role}_BASE_URL`]?.trim()); } catch (error) { result.reason ||= (error as Error).message; }
  if (!apiKey) result.reason ||= `等待团队配置 ${role === 'VISION' ? '观察' : '复核'}模型的 API 密钥；教学流程可直接体验。`;
  result.configured = !result.reason;
  return result;
}

export function resolveConfig(e: Environment): PipelineConfig {
  const rawPipeline = e.MODEL_PIPELINE?.trim() || 'single';
  const pipeline = rawPipeline === 'dual' ? 'dual' : 'single';
  const vision = roleConfig(e, 'VISION');
  const review = pipeline === 'dual' ? roleConfig(e, 'REVIEW') : undefined;
  const code = e.REVIEW_ACCESS_CODE?.trim() || '';
  const reason = !['single', 'dual'].includes(rawPipeline) ? 'MODEL_PIPELINE 需配置为 single 或 dual。' : vision.reason || review?.reason || (code.length < 5 || code.length > 256 ? '请由团队配置 5–256 位的体验口令。' : undefined);
  return { pipeline, vision, review, code, configured: !reason, reason, model: review ? `${vision.model} → ${review.model}` : vision.model };
}

export function publicStatus(config: PipelineConfig): ServiceStatus {
  const roles = [{ role: 'vision' as const, label: config.pipeline === 'dual' ? '首轮观察' : '观察与报告', config: config.vision }, ...(config.review ? [{ role: 'review' as const, label: '第二轮复核', config: config.review }] : [])];
  const dataRecipients = [...new Set(roles.map(item => providerLabel(item.config.provider)))];
  return { configured: config.configured, model: config.model, provider: dataRecipients.join(' + '), requiresAccessCode: true, reason: config.reason, pipeline: config.pipeline,
    models: roles.map(item => ({ role: item.role, label: item.label, provider: providerLabel(item.config.provider), model: item.config.model, configured: item.config.configured, imageInput: item.config.imageInput })), dataRecipients };
}
