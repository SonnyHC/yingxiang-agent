import type { Reference } from './contracts';

export const REFERENCES: Reference[] = [
  { title: 'ACR / RSNA · Chest X-ray', url: 'https://www.radiologyinfo.org/en/info/chestrad', note: '检查用途及局限的背景资料；不能据此确定单个病例诊断。' },
  { title: '多学会声明 · Developing, Purchasing, Implementing and Monitoring AI Tools in Radiology', url: 'https://pubs.rsna.org/doi/10.1148/ryai.230513', note: '关于 AI 能力透明、验证和人工责任的背景资料。' },
  { title: 'WHO · Guidance on large multi-modal models', url: 'https://www.who.int/news/item/18-01-2024-who-releases-ai-ethics-and-governance-guidance-for-large-multi-modal-models', note: '模型可能出现错误和遗漏；需界定应用场景并保留人工监督。' },
];

export function reviewChecklist() {
  return {
    origin: '本项目设计的胸片复核清单；并非指南原文，不构成图像质量自动检测。',
    inputQuality: ['核对方向与体位', '确认覆盖范围', '评估旋转、吸气与曝光', '核对临床问题与既往片'],
    regions: ['气道与纵隔', '心影', '肺野与肺门', '胸膜与膈肌', '骨与软组织', '装置及外部伪影'],
    rules: ['未提供或看不清的项目应明确记录，不能补写正常。', '观察与可能解释分开。', '单张胸片不能排除所有疾病。', '高风险或不确定线索交由医师优先复核。'],
  };
}

export const TOOL_DEFINITIONS = [
  { type: 'function', function: { name: 'get_review_checklist', description: '取得本项目的胸片复核顺序和成像信息核对项。首次处理前必须使用。它不分析像素。', parameters: { type: 'object', properties: {}, required: [] } } },
  { type: 'function', function: { name: 'lookup_reference', description: '查阅本项目维护的三条权威资料索引。用于检查能力局限与人工复核要求；不是实时文献搜索，也不提供患者诊断证据。', parameters: { type: 'object', properties: { topic: { type: 'string', description: '查阅主题，如胸片局限、AI人工复核' } }, required: ['topic'] } } },
];

export function executeTool(name: string, args: unknown) {
  if (name === 'get_review_checklist') return reviewChecklist();
  if (name === 'lookup_reference') return { kind: '静态资料索引', query: typeof args === 'object' && args ? (args as { topic?: string }).topic : '', references: REFERENCES };
  return { error: '不支持的工具。仅能使用已注册的胸片清单和资料索引。' };
}
