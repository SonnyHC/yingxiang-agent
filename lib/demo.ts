import { CASES } from './cases';
import { REFERENCES, reviewChecklist } from './knowledge';
import type { Analysis, Collaboration, Report } from './contracts';

const shared = ['此结果来自固定教学文本，未进行图像推理。', '病例为虚构案例，不对应真实患者或影像。', '未描述的部位不代表正常；胸片不能排除所有疾病。'];
const reports: Record<string, Report> = {
  quality: {
    summary: '先确认投照与吸气条件，再解释心影和肺纹理。',
    quality: ['教学资料记录为 AP 位。', '教学资料记录吸气不足。', '侧位、既往片、症状及其他质量信息待补充。'],
    findings: [{ region: '心影', observation: '文字描述“显得较宽”。', basis: '预设教学文本', uncertainty: '仅有文字，不能测量心胸比或确认心脏增大。' }, { region: '双下肺', observation: '文字描述“纹理较拥挤”。', basis: '预设教学文本', uncertainty: '成像条件可能影响外观，不能据此确定病因。' }],
    differentials: [{ name: '先考虑投照与吸气条件对外观的影响', support: '文本同时给出 AP 位与吸气不足。', against: '缺少原始影像、其他投照及既往片，不能确定这些条件解释了全部所见。', nextCheck: '由医师复核图像质量、临床问题与既往影像。' }],
    priorityReview: ['当前文本不能判断有无急性异常；若存在急性症状，应优先由临床医师评估。'],
    questions: ['是否有完整的正位/侧位片及方向标记？', '拍摄时的体位、吸气配合如何？', '本次检查希望解决什么临床问题？'],
    limitations: shared,
    draft: '【教学草稿｜未进行图像推理】\n检查资料：文本记录 AP 位、吸气不足。\n已有描述：心影显得较宽，双下肺纹理较拥挤。\n待复核：确认投照、吸气及曝光条件，结合完整影像与临床资料判断。\n暂不能确认：心脏增大或肺部病变。未描述部位不能补写正常。',
    references: REFERENCES,
  },
  opacity: {
    summary: '将局灶影的观察描述与病因推断分开，补齐侧位与临床信息。',
    quality: ['教学资料记录为 PA 位。', '侧位、既往片及完整图像质量信息缺失。'],
    findings: [{ region: '右下肺野', observation: '局灶片状密度增高影。', basis: '预设教学文本', uncertainty: '缺少图像，不能确认精确定位、边界或是否为重叠影。' }],
    differentials: [{ name: '局灶密度增高的解释尚未确定', support: '教学文本提供了位置和大致形态。', against: '无症状、侧位或既往片，无法区分不同原因及投影重叠。', nextCheck: '核对原始影像、是否重叠以及相应临床信息。' }],
    priorityReview: ['不要将片状影直接等同于肺炎或肿瘤。'],
    questions: ['有无发热、咳嗽、胸痛等与检查相关的症状？', '既往影像是否有同部位改变？', '是否有侧位片帮助确认位置？'],
    limitations: shared,
    draft: '【教学草稿｜未进行图像推理】\n检查资料：胸部 PA 位教学文本。\n已有描述：右下肺野局灶片状密度增高影。\n待复核：定位、形态、重叠可能及既往变化，结合临床问题解释。\n局限：未提供真实图像、侧位及症状，不能确定病因。',
    references: REFERENCES,
  },
  priority: {
    summary: '当前描述提示需要优先人工复核；先核对方向、外周细线和可能的伪影。',
    quality: ['方向标记尚未核实。', '拍摄体位未知，完整图像缺失。'],
    findings: [{ region: '文字所指右侧肺外周', observation: '细线样影，线外肺纹理显示不清。', basis: '预设教学文本', uncertainty: '无法确认是真实胸膜线还是皮肤皱褶等伪影，方向也未确认。' }],
    differentials: [{ name: '优先核实胸膜异常与伪影', support: '文本描述外周细线及其外侧纹理不清，并记录突发胸痛。', against: '没有原始图像和方向标记，不能确诊气胸或判定严重程度。', nextCheck: '由医师及时核对完整影像、方向、临床状态与伪影可能。' }],
    priorityReview: ['突发胸痛与上述影像文字线索需交由医师及时复核；此演示不提供自动急症筛查或治疗指令。'],
    questions: ['完整影像的左右标记是否清晰？', '细线是否与皮肤皱褶或外部物品有关？', '患者当前临床状态及其他检查信息是否已由医师评估？'],
    limitations: shared,
    draft: '【教学草稿｜未进行图像推理】\n已有描述：文字所指右侧肺外周细线样影，线外肺纹理显示不清。临床文字记录突发胸痛。\n优先复核：核实方向、完整影像及胸膜异常/伪影可能。\n局限：不能据此确诊气胸或判断严重程度，请由医师及时复核。',
    references: REFERENCES,
  },
};

const teachingDifferences: Record<string, Collaboration['review']['disagreements'][number]> = {
  quality: { topic: '心影显宽的解释', initial: '固定示例候选：将心脏增大列为心影显宽的解释之一。', review: '固定复核示例：AP 位和吸气不足会影响外观；仅凭文字不能确认心脏增大。', action: '请医师核对原始影像、投照条件及既往片。' },
  opacity: { topic: '局灶影与病因', initial: '固定示例候选：将炎症列为片状影的可能解释。', review: '固定复核示例：尚缺图像、症状和既往片；不能把片状影直接命名为肺炎。', action: '先核对定位、重叠可能及临床问题，再形成鉴别意见。' },
  priority: { topic: '方向与胸膜线', initial: '固定示例候选：沿用文字中的右侧，把细线作为胸膜异常候选。', review: '固定复核示例：方向未核实，皮肤皱褶等伪影未排除；不能确认侧别或气胸。', action: '请医师及时复核完整影像、方向标记和当前临床状态。' },
};

export function demoAnalysis(caseId: string): Analysis {
  const item = CASES.find(c => c.id === caseId);
  if (!item) throw new Error('请选择已有的教学案例。');
  reviewChecklist();
  return {
    mode: 'demo', model: '预设教学流程（未调用模型）', generatedAt: new Date().toISOString(),
    steps: [
      { id: 'input', title: '读取教学文本', status: 'done', detail: `${item.title}；未读取影像像素。` },
      { id: 'checklist', title: '载入复核清单', status: 'done', detail: '核对成像条件及胸片六个复核区域。' },
      { id: 'reference', title: '读取资料索引', status: 'done', detail: '固定收录的权威背景资料；非实时搜索。' },
      { id: 'draft', title: '展示预设教学草稿', status: 'done', detail: '供练习编辑和人工复核；不是自动判读结果。' },
      { id: 'review', title: '展示两轮协作示例', status: 'done', detail: '首轮、复核和分歧均为固定教学文字；没有模型调用或像素分析。' },
    ], report: structuredClone(reports[caseId]),
    collaboration: {
      initial: { model: '首轮角色（预设文本，未调用模型）', usesImage: false, summary: teachingDifferences[caseId].initial, quality: [...reports[caseId].quality], findings: structuredClone(reports[caseId].findings), limitations: [...shared] },
      review: { model: '复核角色（预设文本，未调用模型）', usesImage: false, agreements: ['固定示例：保留教学材料明确提供的文字所见，同时标明其来源。'], disagreements: [structuredClone(teachingDifferences[caseId])], unresolved: [...reports[caseId].questions, '两轮均未读取图像；没有得到任何真实模型的独立验证。'] },
      isDemo: true,
    },
  };
}

export function demoReply(caseId: string, question: string) {
  const report = reports[caseId];
  if (!report) throw new Error('请选择已有的教学案例。');
  const prefix = '【预设教学回复｜未调用模型、未进行图像推理】\n';
  if (/报告|草稿|所见|总结/.test(question)) return prefix + report.draft;
  if (/局限|确定|诊断|准确|正常|排除/.test(question)) return prefix + report.limitations.join('\n') + '\n' + report.findings.map(f => f.uncertainty).join('\n');
  if (/依据|文献|来源|参考/.test(question)) return prefix + '依据来自页面中明确标注的虚构教学文本；参考资料只用于说明检查与 AI 的一般局限，并不能证明本例诊断。\n' + REFERENCES.map(r => r.title + '：' + r.url).join('\n');
  return prefix + report.summary + '\n建议复核：\n' + report.questions.map((s, i) => `${i + 1}. ${s}`).join('\n') + '\n教学模式仅提供固定主题回复。自由追问需连接真实模型。';
}
