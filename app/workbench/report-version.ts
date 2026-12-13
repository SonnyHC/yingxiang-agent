import type { UploadedRadiograph } from "@/components/radiograph-uploader";
import type { ReadingMessage } from "@/components/reading-chat";
import type { AnalyzeInput, DraftComparison, PhysicianDraft, ResolvedStudy } from "@/lib/contracts";
import { EMPTY_DRAFT, joinDraft, splitDraft, type DraftSections, type ReportDocument } from "@/lib/report-draft";
import type { Analysis } from "./workbench-client";

// A report is a snapshot of one submission. Keep its image descriptors, never its raw pixels or filenames.
type ImageRecord = Pick<UploadedRadiograph, "id" | "width" | "height" | "projection" | "redacted" | "sourceFormat">;
type Addition = { text: string; model?: string; start: number; end: number; edited: boolean };
export type ReportVersion = {
  number: number;
  generatedAt: string;
  analysis?: Analysis;
  study: ResolvedStudy;
  images: ImageRecord[];
  input: Pick<AnalyzeInput, "clinicalContext" | "observations" | "physicianDrafts" | "question" | "studyConfirmed">;
  sections: DraftSections;
  additions: Addition[];
  priorities: string[];
  checked: string[];
  reviewed: boolean;
  modified: boolean;
  stale: boolean;
  exported?: "TXT" | "PDF";
};

function snapshot(number: number, input: AnalyzeInput, images: UploadedRadiograph[], study?: ResolvedStudy) {
  const resolved = study ?? {
    bodyPart: input.bodyPart, anatomy: input.anatomy || "不明", laterality: input.laterality || "不明",
    projection: input.projection, source: "user" as const,
    images: (input.images ?? []).map(({ id, projection }) => ({ id, projection })),
  };
  return {
    number, study: resolved,
    images: images.map(({ id, width, height, redacted, sourceFormat, projection }) => ({
      id, width, height, redacted, sourceFormat,
      projection: resolved.images.find(view => view.id === id)?.projection ?? projection,
    })),
    input: {
      clinicalContext: input.clinicalContext, observations: input.observations, question: input.question,
      studyConfirmed: input.studyConfirmed, physicianDrafts: input.physicianDrafts?.map(draft => ({ ...draft })),
    },
    additions: [], checked: [], reviewed: false, stale: false, modified: false,
  };
}

export function analysisVersion(number: number, input: AnalyzeInput, images: UploadedRadiograph[], analysis: Analysis,
  priorities: string[], previous?: ReportVersion): ReportVersion {
  const sections = splitDraft(analysis.report.draft);
  const next: ReportVersion = {
    ...snapshot(number, input, images, analysis.study),
    analysis: structuredClone(analysis), sections, priorities, generatedAt: analysis.generatedAt,
  };
  // Only an initial, same-input chat draft can be carried into the first analysis.
  if (!previous || previous.stale || previous.analysis) return next;
  const offset = sections.findings ? sections.findings.length + 2 : 0;
  for (const key of Object.keys(sections) as (keyof DraftSections)[]) {
    if (previous.sections[key].trim()) {
      sections[key] = [sections[key], previous.sections[key]].filter(Boolean).join("\n\n");
      next.modified = true;
    }
  }
  next.additions = previous.additions.map(note => ({ ...note, start: note.start + offset, end: note.end + offset }));
  return next;
}

function replyText(reply: ReadingMessage) {
  return (reply.region ? `图 ${reply.imageIndex} · 圈选 ${reply.region.id}｜` : "") + reply.content;
}

export function findAddition(version: ReportVersion | undefined, reply: ReadingMessage) {
  if (!version || reply.role !== "assistant" || reply.analysisSummary) return undefined;
  return version.additions.find(note => note.text === replyText(reply));
}

export function addResponse(current: ReportVersion | undefined, number: number, input: AnalyzeInput, images: UploadedRadiograph[],
  reply: ReadingMessage, generatedAt: string, study?: ResolvedStudy): ReportVersion {
  const version: ReportVersion = current ?? {
    ...snapshot(number, input, images, study), generatedAt,
    sections: { ...EMPTY_DRAFT, findings: input.observations },
    priorities: images.length ? ["核对投照体位", "检查影像可见范围"] : [],
  };
  if (findAddition(version, reply)) return version;
  const text = replyText(reply);
  const findings = [version.sections.findings, text].filter(Boolean).join("\n\n");
  const note = { text, model: reply.model, start: findings.length - text.length, end: findings.length, edited: false };
  return {
    ...version, sections: { ...version.sections, findings }, modified: true, additions: [...version.additions, note],
    reviewed: false, checked: [], exported: undefined,
  };
}

// Determine the changed span of a single textarea edit. A removed paragraph becomes available to add again.
// A partial edit keeps the link to the original answer, even when another paragraph was inserted before it.
function trackEdits(notes: Addition[], before: string, after: string) {
  if (!notes.length || before === after) return notes;
  if (!after.trim()) return [];
  let left = 0, right = before.length;
  const delta = after.length - before.length;
  while (left < Math.min(before.length, after.length) && before[left] === after[left]) left++;
  while (right > left && right + delta > left && before[right - 1] === after[right - 1 + delta]) right--;
  return notes.flatMap(note => {
    if (note.end <= left) return [note];
    if (note.start >= right) return [{ ...note, start: note.start + delta, end: note.end + delta }];
    if (left <= note.start && right >= note.end) return [];
    const start = Math.min(note.start, left);
    const end = Math.max(note.end, right) + delta;
    if (!after.slice(start, end).trim()) return [];
    return [{ ...note, start, end, edited: after.slice(start, end) !== note.text }];
  });
}

export function editSections(version: ReportVersion, sections: DraftSections): ReportVersion {
  const additions = trackEdits(version.additions, version.sections.findings, sections.findings);
  return { ...version, sections, additions, checked: [], reviewed: false, modified: true, exported: undefined };
}

export function displayTime(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString("zh-CN", { hour12: false });
}

function projectionLabel(value: string) {
  return !value || ["体位不明", "未知", "不明"].includes(value) ? "尚未确定，需核实" : value;
}

export function versionCaption(version: ReportVersion) {
  const { anatomy, bodyPart, projection, laterality } = version.study;
  return [anatomy === "不明" ? bodyPart : anatomy, ["左侧", "右侧", "双侧"].includes(laterality) && laterality,
    projection !== "体位不明" && projection].filter(Boolean).join(" · ");
}

export function versionLabel(v: ReportVersion) {
  return [`第 ${v.number} 版`, !v.analysis ? "对话整理" : v.modified ? "人工修改" : "分析稿", v.stale && "已过期"].filter(Boolean).join(" · ");
}

// Use the submission order, even when the model returns its comparisons in a different order.
export function draftRows(images: { id: string }[], drafts?: PhysicianDraft[], comparisons?: DraftComparison[]) {
  return [...images.map(image => image.id), undefined].flatMap((imageId, index) => {
    const draft = drafts?.find(item => item.imageId === imageId);
    if (!draft) return [];
    const result = comparisons?.find(item => item.imageId === imageId);
    const groups = result ? [
      { label: "一致", items: result.agreements },
      { label: "分歧", items: result.discrepancies },
      { label: "可能遗漏", items: result.omissions },
    ].filter(group => group.items.length) : [];
    const note = !result ? "本次未返回对照结果。" : !result.discrepancies.length && !result.omissions.length
      ? "未列出分歧或可能遗漏。" : "";
    return [{ label: imageId === undefined ? "综合稿" : `图 ${index + 1}`, text: draft.text, groups, note }];
  });
}

function checkLabels(v: ReportVersion) {
  return v.priorities.map(item => `[${v.checked.includes(item) ? "已核对" : "待核对"}] ${item}`);
}

export function reportDocument(v: ReportVersion): ReportDocument {
  const { study, images, analysis } = v;
  return {
    generatedAt: displayTime(v.generatedAt),
    metadata: [
      { label: "报告版本", value: versionLabel(v) },
      { label: "检查部位", value: [...new Set([study.bodyPart, study.anatomy, study.laterality])].join(" · ") },
      { label: "体位", value: projectionLabel(study.projection) },
      { label: "输入", value: images.length ? `${images.length} 张影像与文字` : "仅人工文字，未读取影像像素" },
      ...images.map((image, index) => ({ label: `影像 ${index + 1}`, value: `${projectionLabel(image.projection)} · ${image.width} × ${image.height} px${image.redacted ? " · 已应用本地遮盖" : ""}` })),
    ],
    draft: v.sections, reviewed: v.reviewed && !v.stale,
    priorities: checkLabels(v), limitations: analysis?.report.limitations ?? [], references: analysis?.report.references ?? [],
  };
}

function inputKind(hasImages: boolean, readsImage?: boolean) {
  if (!hasImages || readsImage === false) return "仅文字，未读取影像";
  return readsImage ? "影像与文字" : "影像读取状态未知";
}

export function reportText(v: ReportVersion) {
  const { analysis, input, study, images } = v;
  const report = analysis?.report;
  const trace = analysis?.collaboration;
  const hasImages = images.length > 0;
  const drafts = draftRows(images, input.physicianDrafts, report?.draftComparison);
  const models = [...new Set(v.additions.map(note => note.model).filter(Boolean))];
  const lines = [
    "普通 X 光辅助阅片记录", "阅片搭子 · 教学科研原型", "",
    `报告版本：${versionLabel(v)}`,
    `运行模式：${!analysis ? "对话整理" : analysis.mode === "demo" ? "预设教学示例，未进行图像推理" : "实时模型辅助分析"}`,
    `模型：${analysis?.model ?? (models.join("、") || "未记录")}`,
    `生成时间：${displayTime(v.generatedAt)}`, `检查部位：${study.bodyPart}`,
    `具体部位：${study.anatomy}`, `左右侧：${study.laterality}`,
    `检查整体体位：${projectionLabel(study.projection)}`,
    `检查资料来源：${study.source === "model" ? "模型自动识别，仍需医师核实" : "用户提供资料"}`,
    `部位确认：${input.studyConfirmed ? "用户已核对并确认此版本检查资料" : "未经过额外人工部位确认"}`,
    `输入方式：${hasImages ? `${images.length} 张影像与文字` : "仅人工观察文字，未读取影像像素"}`,
    ...images.map((image, i) => `影像 ${i + 1}（${image.id}）：${projectionLabel(image.projection)}，处理尺寸 ${image.width} × ${image.height} px${image.sourceFormat === "dicom" ? "，DICOM 在本地解码并重绘为 JPEG" : ""}${image.redacted ? "，已应用本地遮盖" : ""}`),
    `人工复核状态：${v.stale ? "检查资料已变更，此版本已过期" : v.reviewed ? "用户已勾选人工复核（非医师签署）" : "尚未人工复核"}`,
    "", "【本次提交的资料】", `症状与病史：${input.clinicalContext || "未填写"}`,
    `需重点关注的问题：${input.question || "未填写"}`,
  ];
  if (input.observations) lines.push("", hasImages ? "【医师初步所见】" : "【医师原稿】", input.observations);
  if (drafts.length) {
    lines.push("", "【医师原稿】");
    for (const row of drafts) lines.push(row.label, row.text);
  }
  if (report) {
    lines.push("", "【AI 初稿】", report.draft);
    if (drafts.length) {
      lines.push("", "【医师原稿与 AI 初稿对照】");
      for (const row of drafts) {
        lines.push(row.label);
        for (const group of row.groups) lines.push(group.label, ...group.items.map(item => "· " + item));
        if (row.note) lines.push(row.note);
      }
    }
  }
  lines.push("", "【医师修订稿】", joinDraft(v.sections) || "正文已清空");
  if (v.additions.length) lines.push("", "【已采纳回复的来源】", ...v.additions.map((note, index) =>
    `${index + 1}. ${note.model || "阅片助手"} · ${note.edited ? "人工已编辑" : "已采纳"} · 影像所见第 ${note.start + 1}–${note.end} 字`));
  if (trace) {
    const { initial, review } = trace;
    lines.push("", "【初读与复核记录】", trace.isDemo ? "预设文本协作示例，未调用模型、未分析影像。" : "以下保留两阶段输出，供医师核实。",
      `初读模型：${initial.model}`, `初读输入：${trace.isDemo ? "预设文本" : inputKind(hasImages, initial.usesImage)}`,
      `初读总结：${initial.summary}`, "初读质量限制：", ...initial.quality.map(item => "· " + item),
      "初读观察：", ...initial.findings.map(item => `· ${item.region}：${item.observation}\n  依据：${item.basis}\n  待核实：${item.uncertainty}`),
      "初读局限：", ...initial.limitations.map(item => "· " + item),
      `复核模型：${review.model}`, `复核输入：${trace.isDemo ? "预设文本" : inputKind(hasImages, review.usesImage)}`,
      "一致意见：", ...review.agreements.map(item => "· " + item),
      "分歧与处理建议：", ...(review.disagreements.length ? review.disagreements.map(item =>
        `· ${item.topic}\n  初读：${item.initial}\n  复核：${item.review}\n  人工核实：${item.action}`) : ["未列出分歧。"]),
      "仍需核实：", ...review.unresolved.map(item => "· " + item));
  }
  lines.push("", "【优先复核】", ...checkLabels(v), "", "【待使用者补充的信息】", ...(report?.questions ?? []).map(item => "· " + item),
    "", "【局限与不确定性】", ...(report?.limitations ?? []).map(item => "· " + item),
    "", "【参考资料】", ...(report?.references ?? []).map(item => `${item.title}\n${item.url}\n${item.note}`), "",
    "本文件为教学科研辅助内容，最终判断须由具备资质的医师完成。");
  return lines.join("\n");
}
