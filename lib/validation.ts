import { z } from 'zod';
import type { AnalyzeInput, DraftComparison, PhysicianDraft, RadiographInput } from './contracts';
import { BODY_PARTS, LATERALITY_OPTIONS, MAX_RADIOGRAPH_BYTES, MAX_RADIOGRAPH_IMAGES, getRadiographyProfile } from './radiography';
import { incompleteStudyReview, requireKnownTextStudy, StudyReviewError } from './study-review';

const MAX_IMAGE_DATA_LENGTH = Math.ceil(MAX_RADIOGRAPH_BYTES / 3) * 4 + 32;
const imageId = z.string().regex(/^image-[A-Za-z0-9_-]{1,48}$/);
const imageSchema = z.object({
  id: imageId, data: z.string().max(MAX_IMAGE_DATA_LENGTH), projection: z.string().trim().min(1).max(40),
}).strict();
const imagesSchema = z.array(imageSchema).max(MAX_RADIOGRAPH_IMAGES);
const physicianDraftsSchema = z.array(z.object({
  imageId: imageId.optional(), text: z.string().max(4000).regex(/\S/),
}).strict()).max(MAX_RADIOGRAPH_IMAGES + 1);
type StudyContext = Pick<AnalyzeInput, 'bodyPart'> & Partial<Pick<AnalyzeInput, 'anatomy' | 'laterality'>>;
type ImageSelection = Partial<Pick<AnalyzeInput, 'imageData' | 'images' | 'projection'>>;

export function studyContext(input: StudyContext) {
  const profile = getRadiographyProfile(input.bodyPart);
  if (!profile) throw new Error('不支持该检查部位选项；请从普通 X 光部位中选择，或选择“其他部位”填写。');
  const anatomy = input.anatomy?.trim() || (profile.anatomies.length === 1 ? profile.anatomies[0] : '不明');
  if (profile.allowCustomAnatomy) {
    if (['不明', '未知', '部位不明', '其他部位', '其他'].includes(anatomy) || anatomy.length > 40) throw new Error('选择其他部位时，请填写具体部位（最多 40 字），不能留为不明。');
  } else if (anatomy !== '不明' && !profile.anatomies.includes(anatomy)) throw new Error('具体部位与所选检查部位不匹配，请重新选择。');
  const laterality = input.laterality ?? '不明';
  if (!(LATERALITY_OPTIONS as readonly string[]).includes(laterality)
    || (profile.laterality ? laterality === '不适用' : !['不适用', '不明'].includes(laterality))) {
    throw new Error('左右侧选项与检查部位不匹配；无法确认时请选择“不明”。');
  }
  return { bodyPart: input.bodyPart, anatomy, laterality };
}

function validateImageSelection(input: ImageSelection) {
  if (input.imageData && input.images?.length) throw new Error('请只使用一种图像字段，不能同时提交 imageData 和 images。');
  if (input.images !== undefined) {
    if (!imagesSchema.safeParse(input.images).success) throw new Error('同次检查最多 4 张图像，每张需有效的本地 ID 和体位说明。');
    if (new Set(input.images.map(image => image.id)).size !== input.images.length) throw new Error('图像 ID 重复，请重新选择图片。');
  }
}

const analyzeFields = z.object({
  mode: z.enum(['demo', 'live']), caseId: z.string().max(40).optional(),
  imageData: z.string().max(MAX_IMAGE_DATA_LENGTH).optional(), images: imagesSchema.optional(),
  physicianDrafts: physicianDraftsSchema.optional(),
  clinicalContext: z.string().max(4000).default(''), observations: z.string().max(4000).default(''),
  bodyPart: z.enum(BODY_PARTS).default('部位不明'), anatomy: z.string().trim().min(1).max(40).optional(),
  laterality: z.enum(LATERALITY_OPTIONS).default('不明'),
  projection: z.string().max(40).default('未知'), question: z.string().max(2000).default(''),
  studyConfirmed: z.boolean().default(false),
  autoDetectStudy: z.boolean().default(false),
  // Discard obsolete fields sent by earlier clients.
  consent: z.boolean().optional().transform(() => undefined),
  accessCode: z.string().max(256).optional().transform(() => undefined),
}).strict();

function refineInput(input: AnalyzeInput, context: z.RefinementCtx) {
  try { studyContext(input); validateImageSelection(input); }
  catch (error) { context.addIssue({ code: z.ZodIssueCode.custom, message: error instanceof Error ? error.message : '检查信息无效。' }); }
  const drafts = input.physicianDrafts;
  if (!drafts?.length) return;
  const images = inputImages(input);
  if (input.mode !== 'live' || !images.length ||
    new Set(drafts.map(draft => draft.imageId)).size !== drafts.length ||
    drafts.some(draft => draft.imageId !== undefined && !images.some(image => image.id === draft.imageId))) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['physicianDrafts'], message: '请核对医师原稿所属影像。本次检查每张图可提交一份，另可提交一份综合稿。' });
  }
}

export function physicianDraftError(error: z.ZodError) {
  const issue = error.issues.find(item => item.path[0] === 'physicianDrafts');
  if (issue) return issue.code === z.ZodIssueCode.custom ? issue.message : '请核对医师原稿内容。每份应为 1 至 4000 字，每张图及综合稿各限一份。';
}
export const analyzeSchema = analyzeFields.superRefine(refineInput);
const fraction = z.number().finite().min(0).max(1);
const regionSchema = z.object({
  id: z.number().int().positive().safe(), imageId,
  x: fraction, y: fraction, width: fraction.positive(), height: fraction.positive(),
}).strict();
export const chatSchema = analyzeFields.extend({
  intent: z.enum(['ask', 'teach']).optional(), region: regionSchema.optional(),
  reportContext: z.string().max(20000).optional(),
  messages: z.array(z.object({ role: z.enum(['user', 'assistant']), content: z.string().trim().min(1).max(6000) }).strict()).min(1).max(16),
}).superRefine((input, context) => {
  refineInput(input, context);
  const box = input.region;
  if (!box) return;
  if (input.mode !== 'live' || !inputImages(input).some(image => image.id === box.imageId)
    || box.x + box.width > 1 + Number.EPSILON || box.y + box.height > 1 + Number.EPSILON) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['region'], message: '圈选区域与当前影像不匹配，请重新圈选。' });
  }
  if (input.physicianDrafts?.some(draft => draft.imageId !== undefined && draft.imageId !== box.imageId)) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['physicianDrafts'], message: '圈选提问仅可提交圈选图的医师原稿和综合稿。' });
  }
});

export function inputImages(input: ImageSelection): RadiographInput[] {
  return input.images?.length ? input.images : input.imageData ? [{ id: 'image-1', data: input.imageData, projection: input.projection?.trim() || '体位不明' }] : [];
}

const text = z.string().trim().min(1).max(6000);
const list = z.array(text).max(20);
const comparisons = z.array(z.object({
  imageId: imageId.optional(), agreements: list, discrepancies: list, omissions: list,
}).strict()).max(MAX_RADIOGRAPH_IMAGES + 1);

// Return in submission order even if the model reordered the comparison.
// A missing, repeated or invented target invalidates the entire comparison.
export function readDraftComparison(value: unknown, drafts: PhysicianDraft[]): DraftComparison[] {
  const parsed = comparisons.safeParse(value);
  if (parsed.success && parsed.data.length === drafts.length) {
    const byId = new Map(parsed.data.map(item => [item.imageId, item]));
    if (drafts.every(draft => byId.has(draft.imageId))) return drafts.map(draft => byId.get(draft.imageId)!);
  }
  throw new Error('复核结果未逐份对应医师原稿，或缺少一致、分歧、遗漏字段，请重试。');
}
const finding = z.object({ region: text, observation: text, basis: text, uncertainty: text });
// Internal model eligibility checks are validated before output, never included
// in the public Report contract. They are model reports, not clinical validation.
export const evidenceGateSchema = z.object({
  textApplicable: z.boolean(),
  imageChecks: z.array(z.object({ id: imageId, ordinaryRadiograph: z.boolean(), matchesRequestedRegion: z.boolean(), readable: z.boolean() })).max(MAX_RADIOGRAPH_IMAGES),
});
export const observationSchema = z.object({ applicable: z.boolean(), evidenceGate: evidenceGateSchema, summary: text, quality: list.min(1), findings: z.array(finding).max(20), limitations: list.min(1) });
export const reviewSchema = z.object({ agreements: list, disagreements: z.array(z.object({ topic: text, initial: text, review: text, action: text })).max(15), unresolved: list });
export const reportSchema = z.object({
  summary: text, quality: list.min(1), findings: z.array(finding).max(20),
  differentials: z.array(z.object({ name: text, support: text, against: text, nextCheck: text })).max(10),
  priorityReview: list, questions: list, limitations: list.min(1), draft: z.string().trim().min(1).max(12000),
});
export const reviewedReportSchema = reportSchema.extend({ review: reviewSchema });
export const imageReplySchema = z.object({ reply: text, evidenceGate: evidenceGateSchema });

export function validateEvidenceGate(value: unknown, images: RadiographInput[], stage: string) {
  const parsed = evidenceGateSchema.safeParse(value);
  if (!parsed.success) throw images.length ? incompleteStudyReview(images, stage) : new Error(`${stage}未完整核对材料类别与图像部位，本次已停止，请重试。`);
  const gate = parsed.data;
  const ids = new Set(gate.imageChecks.map(check => check.id));
  if (gate.imageChecks.length !== images.length || ids.size !== images.length || images.some(image => !ids.has(image.id))) {
    throw images.length ? incompleteStudyReview(images, stage) : new Error(`${stage}未逐一核对所有实际接收的图像，本次已停止，请重试。`);
  }
  if (!gate.textApplicable || gate.imageChecks.some(check => !check.ordinaryRadiograph || !check.matchesRequestedRegion || !check.readable)) {
    const reason = `${stage}无法确认所有材料适合所选部位的普通 X 光分析，本次已停止。请核实图像类别、部位与可判读内容。`;
    if (!images.length) throw new Error(reason);
    const code = gate.imageChecks.some(check => !check.ordinaryRadiograph) ? 'IMAGE_NOT_SUPPORTED'
      : gate.imageChecks.some(check => !check.readable) ? 'IMAGE_UNREADABLE' : 'STUDY_MISMATCH';
    throw new StudyReviewError(code, { status: 'rejected', reason, images: images.map(image => {
      const check = gate.imageChecks.find(check => check.id === image.id)!;
      const detail = !check.ordinaryRadiograph ? '本轮未确认属于支持的普通平片。' : !check.readable ? '本轮未确认存在可判读内容。' : !check.matchesRequestedRegion ? '本轮未确认与所选部位相符。' : !gate.textApplicable ? '本轮文字材料与当前检查范围不符。' : '本图通过本轮核对，但同次检查的其他材料未通过。';
      return { id: image.id, bodyPart: '部位不明', anatomy: '不明', projection: image.projection, laterality: '不明', ordinaryRadiograph: check.ordinaryRadiograph, readable: check.readable, needsConfirmation: false, reason: `${stage}：${detail}` };
    }) });
  }
}

export function assertImage(data: string): number {
  const m = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(data);
  if (!m || m[2].length % 4 !== 0) throw new Error('请上传有效的 PNG、JPEG 或 WebP 图像。');
  const encoded = m[2];
  const padding = encoded.endsWith('==') ? 2 : encoded.endsWith('=') ? 1 : 0;
  const byteLength = encoded.length / 4 * 3 - padding;
  if (byteLength > MAX_RADIOGRAPH_BYTES) throw new Error('图像大小不能超过 8 MiB。');
  let bytes: string;
  try { bytes = atob(encoded.slice(0, Math.min(encoded.length, 64))); } catch { throw new Error('图像编码无效。'); }
  const signature = m[1] === 'png' ? bytes.startsWith('\x89PNG\r\n\x1a\n') : m[1] === 'jpeg' ? bytes.startsWith('\xff\xd8\xff') : bytes.startsWith('RIFF') && bytes.slice(8, 12) === 'WEBP';
  if (!signature) throw new Error('图像内容与文件格式不一致，请重新导出图像。');
  return byteLength;
}

export function validateLiveInput(input: StudyContext & ImageSelection & Pick<AnalyzeInput, 'observations'>) {
  const selection = studyContext(input);
  validateImageSelection(input);
  const images = inputImages(input);
  if (!images.length && !input.observations.trim()) throw new Error('请上传所选部位的普通 X 光片，或填写需要梳理的人工观察。');
  if (!images.length) requireKnownTextStudy(selection);
  let total = 0;
  for (const image of images) {
    total += assertImage(image.data);
    if (total > MAX_RADIOGRAPH_BYTES) throw new Error('所有图像处理后的总大小不能超过 8 MiB，请减少图片或压缩后重试。');
  }
}

export function validateDemoInput(input: StudyContext & ImageSelection) {
  const context = studyContext(input);
  if (inputImages(input).length) throw new Error('教学模式不分析上传图像，请切换模型模式。');
  if (context.bodyPart !== '胸部') throw new Error('当前教学案例仅为胸部预设文字；其他部位请使用模型模式。');
}
