import { z } from 'zod';

export const analyzeSchema = z.object({
  mode: z.enum(['demo', 'live']), caseId: z.string().max(40).optional(),
  imageData: z.string().max(11_500_000).optional(), clinicalContext: z.string().max(4000).default(''),
  observations: z.string().max(4000).default(''), bodyPart: z.string().max(40).default('胸部'),
  projection: z.string().max(40).default('未知'), question: z.string().max(2000).default(''),
  consent: z.boolean().default(false),
  // Accept and discard the obsolete field from tabs opened before the public-access update.
  accessCode: z.string().max(256).optional().transform(() => undefined),
}).strict();

export const chatSchema = analyzeSchema.extend({ reportContext: z.string().max(20000).optional(), messages: z.array(z.object({ role: z.enum(['user', 'assistant']), content: z.string().trim().min(1).max(6000) }).strict()).min(1).max(16) });

const text = z.string().trim().min(1).max(6000);
const list = z.array(text).max(20);
const finding = z.object({ region: text, observation: text, basis: text, uncertainty: text });
export const observationSchema = z.object({ applicable: z.boolean(), summary: text, quality: list.min(1), findings: z.array(finding).max(20), limitations: list.min(1) });
export const reviewSchema = z.object({ agreements: list, disagreements: z.array(z.object({ topic: text, initial: text, review: text, action: text })).max(15), unresolved: list });
export const reportSchema = z.object({
  summary: text, quality: list.min(1),
  findings: z.array(finding).max(20),
  differentials: z.array(z.object({ name: text, support: text, against: text, nextCheck: text })).max(10),
  priorityReview: list, questions: list, limitations: list.min(1), draft: z.string().trim().min(1).max(12000),
});
export const reviewedReportSchema = reportSchema.extend({ review: reviewSchema });

export function assertImage(data: string) {
  const m = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(data);
  if (!m || m[2].length % 4 !== 0 || m[2].length > 11_184_812) throw new Error('请上传不超过 8 MB 的 PNG、JPEG 或 WebP 图像。');
  let bytes: string;
  try { bytes = atob(m[2].slice(0, Math.min(m[2].length, 64))); } catch { throw new Error('图像编码无效。'); }
  const signature = m[1] === 'png' ? bytes.startsWith('\x89PNG\r\n\x1a\n') : m[1] === 'jpeg' ? bytes.startsWith('\xff\xd8\xff') : bytes.startsWith('RIFF') && bytes.slice(8, 12) === 'WEBP';
  if (!signature) throw new Error('图像内容与文件格式不一致，请重新导出图像。');
}

export function validateLiveInput(input: { consent: boolean; bodyPart: string; imageData?: string; observations: string }) {
  if (!input.consent) throw new Error('请先确认材料已脱敏且获准用于演示，并同意发送至页面列出的模型服务商处理。');
  if (input.bodyPart !== '胸部') throw new Error('第一版仅支持胸部 X 光片，请选择胸部。');
  if (!input.imageData && !input.observations.trim()) throw new Error('请上传胸部 X 光片，或填写需要梳理的人工观察。');
  if (input.imageData) assertImage(input.imageData);
}
