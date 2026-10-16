import type { Reference } from './contracts';
import { BODY_PARTS, getRadiographyProfile, type BodyPart } from './radiography';

// Static background links, checked against official pages on 2026-10-16.
// These sources do not validate this project's checklists or its model performance.
const COMMON_REFERENCES: Reference[] = [
  { title: '多学会声明 · Developing, Purchasing, Implementing and Monitoring AI Tools in Radiology', url: 'https://pubs.rsna.org/doi/10.1148/ryai.230513', note: '关于 AI 能力透明、验证和人工责任的背景资料。' },
  { title: 'WHO · Guidance on large multi-modal models', url: 'https://www.who.int/news/item/18-01-2024-who-releases-ai-ethics-and-governance-guidance-for-large-multi-modal-models', note: '模型可能出现错误和遗漏；需界定应用场景并保留人工监督。' },
];

const BONE_REFERENCE: Reference = {
  title: 'ACR / RSNA · Bone X-ray',
  url: 'https://www.radiologyinfo.org/en/info/bonerad',
  note: '骨、关节、脊柱和骨盆普通摄影的用途与局限背景；软组织和隐匿骨折可能显示不足，不能据此确定个体诊断。',
};

const BODY_PART_REFERENCES: Record<BodyPart, Reference[]> = {
  胸部: [
    { title: 'ACR / RSNA · Chest X-ray', url: 'https://www.radiologyinfo.org/en/info/chestrad', note: '胸部普通摄影的用途及局限背景；阴性胸片不能排除全部胸部疾病，不能据此确定单个病例诊断。' },
  ],
  四肢骨关节: [BONE_REFERENCE],
  脊柱: [
    BONE_REFERENCE,
    { title: 'ACR / RSNA · Low Back Pain', url: 'https://www.radiologyinfo.org/en/info/acs-low-back-pain', note: '仅针对腰痛的检查选择背景，提示临床情境影响影像选择；不是全部脊柱节段的诊断标准，也不说明普通片能排除神经受压。' },
  ],
  骨盆: [
    BONE_REFERENCE,
    { title: 'ACR / RSNA · Acute Hip Pain–Suspected Fracture', url: 'https://www.radiologyinfo.org/en/info/acs-acute-hip-pain-suspected-fracture', note: '跌倒或轻微外伤后髋部疑似骨折的髋部、骨盆影像背景；不覆盖高速外伤，不能推广为全部骨盆环损伤规则或阴性片排除依据。' },
  ],
  腹部: [
    { title: 'ACR / RSNA · Abdominal X-ray', url: 'https://www.radiologyinfo.org/en/info/abdominrad', note: '腹部普通摄影的用途、体位与检查局限背景；不能据此排除腹部急症或确定某张腹片的诊断。' },
  ],
};

export function referencesForBodyPart(bodyPart: string): Reference[] {
  if (!(BODY_PARTS as readonly string[]).includes(bodyPart)) return [];
  // Keep returned entries independent across requests and from the legacy export.
  return [...BODY_PART_REFERENCES[bodyPart as BodyPart], ...COMMON_REFERENCES].map(reference => ({ ...reference }));
}

// Retained for the original chest-only teaching fixtures and legacy consumers.
export const REFERENCES: Reference[] = referencesForBodyPart('胸部');

const CHECKLIST_ORIGIN = '本项目设计的普通 X 光复核清单，并非指南原文；工具不分析像素，不构成图像质量自动检测。所链接资料不代表对本清单或模型的认可；本项目尚未完成临床性能验证。';
const REVIEW_RULES = [
  '未提供或看不清的项目应明确记录，不能补写正常；未读取像素时只能整理人工观察，并明确说明。',
  '部位、具体部位、左右侧或体位不明必须保留不明，不能猜测左右。',
  '仅比较同一次检查实际提供的视图；单张视图不能代替未提供的视图。',
  '观察与可能解释分开，不编造测量值、置信度或已排除的疾病。',
  '影像与所选部位不符或并非普通 X 线摄影时，应停止当前部位流程，不得悄悄切换部位。',
  '高风险或不确定线索交由医师优先复核；模型一致意见不证明正确，阴性普通片不能排除全部疾病。',
  '本清单只组织已有材料的复核；不作为重新摆位、追加投照或治疗的操作指令。',
];

export function reviewChecklist(bodyPart = '胸部', anatomy?: string) {
  const profile = getRadiographyProfile(bodyPart);
  const selectedAnatomy = anatomy?.trim() || '不明';
  const error = !profile
    ? '不支持的检查部位；未返回其他部位的清单。'
    : selectedAnatomy !== '不明' && !profile.anatomies.includes(selectedAnatomy)
      ? '具体部位与检查部位不匹配；请核对输入，未切换部位。'
      : undefined;
  return {
    origin: CHECKLIST_ORIGIN,
    bodyPart,
    anatomy: selectedAnatomy,
    ...(error ? { error } : {}),
    inputQuality: !error && profile ? [...profile.inputQuality] : [],
    regions: !error && profile ? [...profile.regions] : [],
    reportFocus: !error && profile ? [...profile.reportFocus] : [],
    rules: [...REVIEW_RULES],
  };
}

export const TOOL_DEFINITIONS = [
  { type: 'function', function: { name: 'get_review_checklist', description: '取得本项目为当前检查部位设计的复核顺序和成像信息核对项。首次处理前必须使用。部位由服务端请求上下文确定，工具不分析像素，清单未经临床性能验证。', parameters: { type: 'object', properties: {}, required: [], additionalProperties: false } } },
  { type: 'function', function: { name: 'lookup_reference', description: '查阅当前检查部位及 AI 人工复核的静态背景资料索引。部位由服务端请求上下文确定，topic 仅记录主题；不是实时文献搜索，不提供患者诊断证据，不证明本项目有效。', parameters: { type: 'object', properties: { topic: { type: 'string', description: '查阅主题，如当前部位普通片局限、AI 人工复核' } }, required: ['topic'], additionalProperties: false } } },
];

export function executeTool(name: string, args: unknown, context?: { bodyPart: string; anatomy?: string }) {
  // Only the validated request context selects a body part. Never accept routing
  // metadata from model-supplied tool arguments, even for legacy two-argument calls.
  const bodyPart = context?.bodyPart ?? '胸部';
  if (name === 'get_review_checklist') return reviewChecklist(bodyPart, context?.anatomy);
  if (name === 'lookup_reference') {
    const topic = typeof args === 'object' && args && !Array.isArray(args) ? (args as { topic?: unknown }).topic : undefined;
    const checklist = reviewChecklist(bodyPart, context?.anatomy);
    return {
      kind: '静态资料索引',
      bodyPart,
      anatomy: checklist.anatomy,
      query: typeof topic === 'string' ? topic.slice(0, 200) : '',
      ...(checklist.error ? { error: checklist.error } : {}),
      references: checklist.error ? [] : referencesForBodyPart(bodyPart),
      limitation: '资料仅说明检查用途、局限与人工监督，不是实时检索，不构成个体诊断或本项目临床性能的证据。',
    };
  }
  return { error: '不支持的工具。仅能使用已注册的普通 X 光复核清单和资料索引。' };
}
