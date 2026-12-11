"use client";
import { useEffect, useRef, useState, type ComponentType, type ReactNode } from "react";
import { ReadingChat, type ReadingAction, type ReadingMessage } from "@/components/reading-chat";
import { normalizeRegion, type ImageRegion } from "@/lib/region-selection";
import ReportDraftEditor from "@/components/report-draft-editor";
import { EMPTY_DRAFT, splitDraft, joinDraft, type DraftSections } from "@/lib/report-draft";
import { downloadReportFile, type SaveReportFile } from "@/lib/report-file";
import type { ExampleCase } from "@/lib/example-cases";
import { AnalysisRequestError, analysisFailure, analysisHttpError, checkAnalysisBody } from "@/lib/analysis-request";
import StudyReviewPanel from "@/components/study-review-panel";
import type { AnalyzeInput, AnalysisProgress, ChatInput, ChatResult, ResolvedStudy, StudyReview, StudySelection } from "@/lib/contracts";
import RadiographUploader, { type UploadedRadiograph } from "@/components/radiograph-uploader";
import { BODY_PARTS, LATERALITY_OPTIONS, MAX_RADIOGRAPH_BYTES, RADIOGRAPHY_PROFILES, type BodyPart } from "@/lib/radiography";
import {
  ArrowRight, BookOpen, Check, CheckCheck,
  ChevronDown, CircleHelp, ClipboardCheck,
  Download, FileText, Focus, Info, Layers3, LoaderCircle, PanelRight, Pencil,
  LockKeyhole, ChevronLeft, Ellipsis, RotateCcw, ScanLine, ShieldCheck,
  X,
} from "lucide-react";

type WorkbenchProps = {
  request: (path: string, init?: RequestInit) => Promise<Response>;
  host: "web" | "desktop";
  BrandLink: ComponentType<{ children: ReactNode }>;
  sessionControls?: ReactNode;
  saveFile?: SaveReportFile;
  analysisBodyLimit?: number;
};

type Mode = "demo" | "live";
type InspectorTab = "conversation" | "details" | "findings" | "draft";
type ChatTurn = { question: ReadingMessage; intent: "ask" | "teach" };
type ModelStatus = { role: "vision" | "review"; label: string; provider: string; model: string; configured: boolean; imageInput: boolean };
type Status = { configured: boolean; model: string; provider: string; reason?: string; pipeline?: "single" | "dual"; models?: ModelStatus[]; dataRecipients?: string[] };
type Analysis = {
  mode: Mode; model: string; generatedAt: string;
  outputStyle?: "concise";
  study?: ResolvedStudy;
  steps: { id: string; title: string; status: "done"; detail: string }[];
  report: {
    summary: string; quality: string[];
    findings: { region: string; observation: string; basis: string; uncertainty: string }[];
    differentials: { name: string; support: string; against: string; nextCheck: string }[];
    priorityReview: string[]; questions: string[]; limitations: string[]; draft: string;
    references: { title: string; url: string; note: string }[];
  };
  collaboration?: {
    initial: { model: string; usesImage?: boolean; summary: string; quality: string[]; findings: { region: string; observation: string; basis: string; uncertainty: string }[]; limitations: string[] };
    review: { model: string; usesImage: boolean; agreements: string[]; disagreements: { topic: string; initial: string; review: string; action: string }[]; unresolved: string[] };
    isDemo: boolean;
  };
};
type RunOutcome = "idle" | "running" | "complete" | "confirmation" | "rejected" | "error" | "cancelled";
const RUN_LABELS: Record<RunOutcome, string> = { idle: "尚未提交", running: "正在处理", complete: "处理完成", confirmation: "等待核对资料", rejected: "本次未进入判读", error: "本次未完成", cancelled: "已取消" };
function durationLabel(ms: number) { const seconds = Math.floor(ms / 1000); return seconds < 60 ? `${seconds} 秒` : `${Math.floor(seconds / 60)} 分 ${seconds % 60} 秒`; }
function projectionLabel(value: string | undefined, pending = false) { return !value || ["体位不明", "不明", "未知"].includes(value) ? pending ? "自动识别" : "尚未确定，需核实" : value; }
function isProgress(value: unknown): value is AnalysisProgress {
  if (!value || typeof value !== "object") return false;
  const p = value as AnalysisProgress;
  return ["input", "study-review", "vision", "checklist", "reference", "review"].includes(p.stage) && ["running", "done"].includes(p.status) &&
    typeof p.label === "string" && p.label.length <= 300 && typeof p.detail === "string" && p.detail.length <= 6000 &&
    (p.model === undefined || typeof p.model === "string" && p.model.length <= 300) && Number.isFinite(p.elapsedMs) && p.elapsedMs >= 0;
}
async function readBoundedJSON(response: Response, signal: AbortSignal): Promise<unknown> {
  if (!response.body) throw new Error("未收到服务响应，请重试。");
  const reader = response.body.getReader(), decoder = new TextDecoder("utf-8", { fatal: true });
  let size = 0, text = "";
  const cancel = () => { void reader.cancel().catch(() => {}); };
  signal.addEventListener("abort", cancel, { once: true });
  try {
    while (true) {
      const { value, done } = await reader.read();
      signal.throwIfAborted();
      if (done) break;
      size += value.byteLength;
      if (size > 2 * 1024 * 1024) throw new Error("服务响应超过读取范围，请重试。");
      text += decoder.decode(value, { stream: true });
    }
    return JSON.parse(text + decoder.decode());
  } finally { signal.removeEventListener("abort", cancel); await reader.cancel().catch(() => {}); reader.releaseLock(); }
}
function assertAnalysis(value: unknown, input: AnalyzeInput): asserts value is Analysis {
  const data = value as Analysis | null;
  if (!data || !["live", "demo"].includes(data.mode) || typeof data.model !== "string" || typeof data.generatedAt !== "string" || !Array.isArray(data.steps) || !data.report || typeof data.report.summary !== "string" || typeof data.report.draft !== "string" ||
    ![data.report.quality, data.report.findings, data.report.differentials, data.report.priorityReview, data.report.questions, data.report.limitations, data.report.references].every(Array.isArray)) throw new Error("服务返回的报告不完整，请重新提交。");
  const strings = (value: unknown) => Array.isArray(value) && value.every((item) => typeof item === "string");
  const fields = (value: unknown, keys: string[]) => Boolean(value) && typeof value === "object" && keys.every((key) => typeof (value as Record<string, unknown>)[key] === "string");
  if (![data.report.quality, data.report.priorityReview, data.report.questions, data.report.limitations].every(strings) ||
    !data.steps.every((step) => fields(step, ["id", "title", "status", "detail"])) ||
    !data.report.findings.every((item) => fields(item, ["region", "observation", "basis", "uncertainty"])) ||
    !data.report.differentials.every((item) => fields(item, ["name", "support", "against", "nextCheck"])) ||
    !data.report.references.every((item) => fields(item, ["title", "url", "note"]))) throw new Error("报告字段不完整，请重新提交。");
  if (data.collaboration) {
    const trace = data.collaboration;
    if (!trace.initial || !trace.review || !fields(trace.initial, ["model", "summary"]) || !fields(trace.review, ["model"]) ||
      ![trace.initial.quality, trace.initial.limitations, trace.review.agreements, trace.review.unresolved].every(strings) ||
      !Array.isArray(trace.initial.findings) || !trace.initial.findings.every((item) => fields(item, ["region", "observation", "basis", "uncertainty"])) ||
      !Array.isArray(trace.review.disagreements) || !trace.review.disagreements.every((item) => fields(item, ["topic", "initial", "review", "action"]))) throw new Error("模型协作记录不完整，请重新提交。");
  }
  const study = data.study;
  if (study) {
    const ids = input.images?.map((image) => image.id) ?? [];
    if (!BODY_PARTS.includes(study.bodyPart as BodyPart) || study.bodyPart === "部位不明" || ![study.anatomy, study.laterality, study.projection].every((item) => typeof item === "string" && item.length > 0 && item.length <= 40) || !["model", "user"].includes(study.source) ||
      !Array.isArray(study.images) || study.images.length !== ids.length || new Set(study.images.map((image) => image.id)).size !== ids.length || study.images.some((image) => !ids.includes(image.id) || typeof image.projection !== "string" || image.projection.length > 40)) throw new Error("返回的检查资料与本次影像不一致，请重新提交。");
  }
}
const EMPTY_STATUS: Status = { configured: false, model: "", provider: "DeepSeek" };


function imageInputLabel(hasImages: boolean, usesImage?: boolean) {
  if (!hasImages || usesImage === false) return "仅文字，未读取影像";
  return usesImage === true ? "影像与文字" : "影像读取状态未知";
}
function displayTime(value: string) { const d = new Date(value); return Number.isNaN(d.getTime()) ? value : d.toLocaleString("zh-CN", { hour12: false }); }
function scrollBehavior(): ScrollBehavior { return window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth"; }
function isDesktopWorkbench() { return window.matchMedia("(min-width: 1024px) and (min-height: 600px)").matches; }
function collectReviewPriorities(analysis: Analysis) {
  const items: { topics: string[]; text: string }[] = [];
  const byText = new Map<string, (typeof items)[number]>();
  const add = (text: string, topic?: string) => {
    let item = byText.get(text);
    if (!item) {
      item = { topics: [], text };
      byText.set(text, item);
      items.push(item);
    }
    if (topic && topic !== text && !item.topics.includes(topic)) item.topics.push(topic);
  };
  analysis.report.priorityReview.forEach((item) => add(item));
  if (analysis.outputStyle === "concise" && items.length > 0) return items;
  analysis.collaboration?.review.disagreements.forEach((item) => add(item.action, item.topic));
  analysis.collaboration?.review.unresolved.forEach((item) => add(item));
  return items;
}
export default function WorkbenchClient({ request, BrandLink, host, sessionControls, saveFile = downloadReportFile, analysisBodyLimit }: WorkbenchProps) {
  const [clinicalContext, setClinicalContext] = useState("");
  const [observations, setObservations] = useState("");
  const [projection, setProjection] = useState("体位不明");
  const [bodyPart, setBodyPart] = useState<BodyPart>("部位不明");
  const [anatomy, setAnatomy] = useState("");
  const [laterality, setLaterality] = useState<(typeof LATERALITY_OPTIONS)[number]>("不明");
  const [question, setQuestion] = useState("");
  const [images, setImages] = useState<UploadedRadiograph[]>([]);
  const [caseRevision, setCaseRevision] = useState(0);
  const [status, setStatus] = useState<Status>(EMPTY_STATUS);
  const [statusLoading, setStatusLoading] = useState(true);
  const [statusError, setStatusError] = useState("");
  const [consent, setConsent] = useState(false);
  const [consentNotice, setConsentNotice] = useState("");
  const [supplementaryOpen, setSupplementaryOpen] = useState(true);
  const [analysis, setAnalysis] = useState<Analysis | null>(null);
  const [studyConfirmed, setStudyConfirmed] = useState(false);
  const [pendingReview, setPendingReview] = useState<{ review: StudyReview; input: AnalyzeInput; version: number; turn?: ChatTurn } | null>(null);
  const [draftSections, setDraftSections] = useState<DraftSections>({ ...EMPTY_DRAFT });
  const draft = joinDraft(draftSections);
  const [pdfExporting, setPdfExporting] = useState(false);
  const [pdfError, setPdfError] = useState("");
  const [reviewed, setReviewed] = useState(false);
  const [loading, setLoading] = useState(false);
  const [progress, setProgress] = useState<AnalysisProgress[]>([]);
  const [runOutcome, setRunOutcome] = useState<RunOutcome>("idle");
  const [elapsedMs, setElapsedMs] = useState(0);
  const runStartedAt = useRef(0);
  const [processing, setProcessing] = useState(false);
  const [exampleLoading, setExampleLoading] = useState(false);
  const [pendingExampleFile, setPendingExampleFile] = useState<{ file: File; version: number } | null>(null);
  const [error, setError] = useState("");
  const [retryAnalysis, setRetryAnalysis] = useState<{ input: AnalyzeInput; version: number } | null>(null);
  const [uploadError, setUploadError] = useState("");
  const [inputNotice, setInputNotice] = useState("");
  const [tab, setTab] = useState<InspectorTab>("conversation");
  const [inspectorOpen, setInspectorOpen] = useState(true);
  const [region, setRegion] = useState<ImageRegion | null>(null);
  const [locateRegion, setLocateRegion] = useState<{ region: ImageRegion; revision: number } | null>(null);
  const [selectRegionRequest, setSelectRegionRequest] = useState(0);
  const [teaching, setTeaching] = useState(false);
  const [actionHint, setActionHint] = useState<ReadingAction | "上传影像" | null>(null);
  const [showConsent, setShowConsent] = useState(false);
  const [chatStudy, setChatStudy] = useState<ResolvedStudy>();
  const [draftModified, setDraftModified] = useState(false);
  const [draftEditing, setDraftEditing] = useState(false);
  const [checkedItems, setCheckedItems] = useState<string[]>([]);
  const [messages, setMessages] = useState<ReadingMessage[]>([]);
  const [chatInput, setChatInput] = useState("");
  const [chatLoading, setChatLoading] = useState(false);
  const [chatError, setChatError] = useState("");
  const [chatRequest, setChatRequest] = useState<{ input: AnalyzeInput; turn: ChatTurn } | null>(null);
  const [helpOpen, setHelpOpen] = useState(false);
  const workbenchRoot = useRef<HTMLDivElement>(null);
  const exampleTrigger = useRef<HTMLButtonElement>(null);
  const requestVersion = useRef(0);
  const activeController = useRef<AbortController | null>(null);
  const chatConsent = useRef<HTMLInputElement>(null);
  const supplementaryDetails = useRef<HTMLDetailsElement>(null);
  const consentInput = useRef<HTMLInputElement>(null);
  const configurationButton = useRef<HTMLButtonElement>(null);
  const studyReviewRegion = useRef<HTMLDivElement>(null);
  const helpModal = useRef<HTMLElement>(null);
  const resultHeading = useRef<HTMLHeadingElement>(null);
  const observationInput = useRef<HTMLTextAreaElement>(null);
  const busy = loading || chatLoading || processing || exampleLoading || Boolean(pendingExampleFile);
  const models: ModelStatus[] = status.models ?? [{ role: "vision", label: "影像辅助模型", provider: status.provider, model: status.model, configured: status.configured, imageInput: true }];
  const recipients = status.dataRecipients?.length ? status.dataRecipients.join("、") : [...new Set(models.filter((model) => model.configured).map((model) => model.provider))].join("、");
  const destination = (host === "desktop" ? "团队模型网关，再转交" : "") + (recipients || "配置后显示的模型服务");
  const profile = RADIOGRAPHY_PROFILES[bodyPart];
  const lateralities = LATERALITY_OPTIONS.filter((item) => profile.laterality ? item !== "不适用" : item === "不适用" || item === "不明");
  const hasImages = images.length > 0;
  const composingHistory = !analysis && !region && !teaching;
  const historySent = messages.some(message => message.caseSubmission);
  const resolvedStudy = analysis?.study ?? chatStudy;
  const hasDraft = Boolean(analysis || draftModified);
  const caseHasWork = Boolean(hasImages || clinicalContext || observations || question || bodyPart !== "部位不明" ||
    anatomy || laterality !== "不明" || projection !== "体位不明" || consent || hasDraft || messages.length || chatInput || busy);
  const imageIndex = images.findIndex(item => item.id === region?.imageId) + 1;
  const displayStudy = resolvedStudy ?? { bodyPart, anatomy: anatomy || "不明", laterality, projection };
  const displayImages = images.map((image) => ({ ...image, projection: resolvedStudy?.images.find((entry) => entry.id === image.id)?.projection ?? image.projection }));
  const examLabel = [displayStudy.bodyPart, displayStudy.anatomy === displayStudy.bodyPart ? "" : displayStudy.anatomy, `侧别：${displayStudy.laterality}`].filter(Boolean).join(" · ");
  const reviewPriorities = analysis ? collectReviewPriorities(analysis) : [];
  const supplementarySummary = [
    bodyPart === "部位不明" ? "部位自动识别" : [bodyPart, anatomy && anatomy !== bodyPart ? anatomy : ""].filter(Boolean).join(" "),
    projection === "体位不明" ? "" : projection,
    clinicalContext.trim() ? "已填病史" : "",
    observations.trim() ? "已填所见" : "",
  ].filter(Boolean).join(" · ");
  const completeness = [
    { label: "影像", present: hasImages },
    { label: "体位", present: projection !== "体位不明" || (hasImages && images.every((image) => image.projection && image.projection !== "体位不明")) },
    { label: "症状与病史", present: Boolean(clinicalContext.trim()) },
    { label: "医师初步所见", present: Boolean(observations.trim()) },
  ];

  useEffect(() => {
    if (!loading) return;
    const timer = window.setInterval(() => setElapsedMs(performance.now() - runStartedAt.current), 1000);
    return () => window.clearInterval(timer);
  }, [loading]);

  useEffect(() => {
    if (!pendingExampleFile || processing || pendingExampleFile.version !== requestVersion.current) return;
    // Hand the public example to the uploader's normal decoding/size/metadata pipeline,
    // after the replacement inputs have committed. Do not bypass it with a data URL.
    const picker = workbenchRoot.current?.querySelector<HTMLInputElement>('input[type="file"]');
    if (!picker || picker.disabled) { setUploadError("示例图片暂时无法载入，请重新选择。"); setPendingExampleFile(null); return; }
    const transfer = new DataTransfer(); transfer.items.add(pendingExampleFile.file);
    picker.files = transfer.files;
    picker.dispatchEvent(new Event("change", { bubbles: true }));
    setPendingExampleFile(null);
  }, [pendingExampleFile, processing]);

  async function loadExample(example: ExampleCase) {
    if (busy) return;
    resetCase(!caseHasWork && teaching);
    const group = BODY_PARTS.includes(example.bodyPart as BodyPart) ? example.bodyPart as BodyPart : "部位不明";
    const exampleProfile = RADIOGRAPHY_PROFILES[group];
    setBodyPart(group); setAnatomy(exampleProfile.anatomies.includes(example.anatomy) ? example.anatomy : exampleProfile.allowCustomAnatomy ? example.anatomy.slice(0, 40) : "");
    setLaterality(LATERALITY_OPTIONS.includes(example.laterality as (typeof LATERALITY_OPTIONS)[number]) && (exampleProfile.laterality ? example.laterality !== "不适用" : ["不明", "不适用"].includes(example.laterality)) ? example.laterality as (typeof LATERALITY_OPTIONS)[number] : "不明");
    setProjection(exampleProfile.projections.includes(example.projection) ? example.projection : "体位不明");
    setClinicalContext(example.clinicalContext); setObservations(example.observations); setQuestion("");
    if (!example.image) return;
    setExampleLoading(true);
    const version = requestVersion.current;
    const controller = new AbortController(); activeController.current = controller;
    let timedOut = false;
    const timeout = window.setTimeout(() => { timedOut = true; controller.abort(); }, 30_000);
    try {
      if (!example.image.src.startsWith("/examples/") || example.image.src.includes("..")) throw new Error("示例路径无效，请选择其他示例。");
      const response = await fetch(example.image.src, { signal: controller.signal });
      if (!response.ok) throw new Error("示例图片载入失败，请重新选择。");
      if (Number(response.headers.get("content-length")) > MAX_RADIOGRAPH_BYTES) throw new Error("示例图片超过上传限额。");
      const blob = await response.blob();
      if (controller.signal.aborted || requestVersion.current !== version) return;
      if (!blob.size || blob.size > MAX_RADIOGRAPH_BYTES) throw new Error("示例图片为空或超过上传限额。");
      setPendingExampleFile({ file: new File([blob], example.image.filename, { type: blob.type }), version });
    } catch (err) {
      if (requestVersion.current !== version || controller.signal.aborted && !timedOut) return;
      setUploadError(timedOut ? "示例载入超时，请重新选择。" : err instanceof Error ? err.message : "示例载入失败，请重试。");
    } finally {
      window.clearTimeout(timeout);
      if (requestVersion.current === version) { setExampleLoading(false); activeController.current = null; }
    }
  }

  async function fetchStatus() {
    if (consent) setConsentNotice("模型配置已重新检查，请核对接收方并重新授权。");
    clearResult(); setConsent(false);
    setStatusLoading(true); setStatusError("");
    try {
      const response = await request("/api/status", { cache: "no-store" });
      if (!response.ok) throw new Error("暂时无法读取模型状态");
      setStatus(await response.json()); setConsent(false);
    } catch { setStatus(EMPTY_STATUS); setStatusError("模型配置状态读取失败，可重试。"); }
    finally { setStatusLoading(false); }
  }
  useEffect(() => {
    let cancelled = false;
    request("/api/status", { cache: "no-store" }).then(async (response) => {
      if (!response.ok) throw new Error("无法读取模型状态");
      const data = await response.json() as Status;
      if (!cancelled) setStatus(data);
    }).catch(() => { if (!cancelled) setStatusError("模型配置状态读取失败，可重试。"); }).finally(() => { if (!cancelled) setStatusLoading(false); });
    return () => { cancelled = true; activeController.current?.abort(); };
  }, [request]);
  useEffect(() => {
    if (!analysis && !pendingReview && !error && !loading) return;
    resultHeading.current?.focus({ preventScroll: true });
  }, [analysis, pendingReview, error, loading]);
  useEffect(() => {
    const closeWorkflow = (event: PointerEvent | KeyboardEvent | FocusEvent) => {
      const workflow = workbenchRoot.current?.querySelector<HTMLDetailsElement>(".model-workflow[open]");
      if (!workflow) return;
      if (event instanceof KeyboardEvent) {
        if (event.key !== "Escape") return;
        if (workflow.contains(document.activeElement)) workflow.querySelector("summary")?.focus();
      } else if (!isDesktopWorkbench() || workflow.contains(event.target as Node)) return;
      workflow.open = false;
    };
    document.addEventListener("pointerdown", closeWorkflow);
    document.addEventListener("focusin", closeWorkflow);
    document.addEventListener("keydown", closeWorkflow);
    return () => {
      document.removeEventListener("pointerdown", closeWorkflow);
      document.removeEventListener("focusin", closeWorkflow);
      document.removeEventListener("keydown", closeWorkflow);
    };
  }, []);
  useEffect(() => {
    if (!helpOpen) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const previousFocus = document.activeElement as HTMLElement | null;
    const dialog = helpModal.current;
    const focusable = dialog?.querySelectorAll<HTMLElement>('button:not([disabled]), a[href], input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex="0"]');
    focusable?.[0]?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setHelpOpen(false);
      if (event.key === "Tab" && focusable?.length) {
        const first = focusable[0]; const last = focusable[focusable.length - 1];
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener("keydown", onKey);
      previousFocus?.focus();
    };
  }, [helpOpen]);

  function handleRegionChange(next: ImageRegion | null) {
    setRegion(next);
    if (next && !pendingReview) {
      setInspectorOpen(true); setTab("conversation");
    }
  }

  function clearResult() {
    setRetryAnalysis(null);
    setChatRequest(null);
    requestVersion.current += 1;
    activeController.current?.abort();
    activeController.current = null;
    setPendingReview(null); setStudyConfirmed(false);
    setProgress([]); setRunOutcome("idle"); setElapsedMs(0);
    setExampleLoading(false); setPendingExampleFile(null);
    setAnalysis(null); setDraftSections({ ...EMPTY_DRAFT }); setPdfError(""); setReviewed(false); setError(""); setUploadError("");
    setMessages([]); setChatInput(""); setChatError(""); setLoading(false); setChatLoading(false); setCheckedItems([]);
    setRegion(null); setLocateRegion(null); setActionHint(null); setShowConsent(false);
    setChatStudy(undefined); setDraftModified(false);
    if (hasDraft) setDraftEditing(false);
  }
  function invalidateInput() {
    if (consent) setConsentNotice("检查资料已更改，原授权已撤销。");
    if (analysis || messages.length || pendingReview || loading || chatLoading) setInputNotice("检查资料已修改，请重新分析。原结果与追问已清除，请重新确认资料使用授权后提交。");
    clearResult(); setConsent(false);
  }
  function editInput(setter: (value: string) => void, value: string) { invalidateInput(); setter(value); }
  function editClinicalContext(value: string) {
    if (value === clinicalContext && !historySent) return;
    if (consent || pendingReview || runOutcome !== "idle" || messages.length || hasDraft || chatLoading || chatError) {
      invalidateInput();
      if (consent) setShowConsent(true);
    }
    setClinicalContext(value);
  }
  function resetCase(keepTeaching = false) {
    clearResult();
    setCaseRevision(previous => previous + 1);
    setImages([]); setClinicalContext(""); setObservations(""); setQuestion("");
    setBodyPart("部位不明"); setAnatomy(""); setProjection("体位不明"); setLaterality("不明");
    setConsent(false); setConsentNotice(""); setInputNotice(""); setProcessing(false);
    setTeaching(keepTeaching); setSelectRegionRequest(0); setDraftEditing(false);
    setTab("conversation"); setInspectorOpen(true); setSupplementaryOpen(true);
  }
  function changeBodyPart(next: BodyPart) {
    invalidateInput();
    setBodyPart(next);
    // An unselected joint/spinal segment remains unknown; never choose the
    // first option on the user's behalf. A same-named region is unambiguous.
    setAnatomy(RADIOGRAPHY_PROFILES[next].anatomies.includes(next) ? next : "");
    setLaterality("不明"); setProjection("体位不明");
    setImages((current) => current.map((image) => ({ ...image, projection: "体位不明" })));
  }
  function changeImages(next: UploadedRadiograph[]) {
    if (images.length && !next.length) { resetCase(); return; }
    invalidateInput();
    if (!images.length && next.length) setSupplementaryOpen(true);
    setImages(next);
  }
  function changeProcessing(next: boolean) {
    if (next) invalidateInput();
    setProcessing(next);
  }
  function focusInput(target: HTMLElement | null) {
    if (!target) return;
    target.focus({ preventScroll: true });
    target.scrollIntoView({ behavior: scrollBehavior(), block: "center" });
  }
  function revealSupplementary(id: string) {
    setTab("details"); setInspectorOpen(true);
    setSupplementaryOpen(true);
    // Open before measuring or focusing: controls inside closed details cannot receive focus.
    if (supplementaryDetails.current) supplementaryDetails.current.open = true;
    window.requestAnimationFrame(() => focusInput(document.getElementById(id)));
  }
  function supplementInputs() {
    revealSupplementary("clinical-context");
  }
  function payload(): AnalyzeInput {
    return {
      mode: "live", clinicalContext, observations, bodyPart, anatomy: anatomy || "不明", laterality, projection, question, consent, studyConfirmed, autoDetectStudy: hasImages && bodyPart === "部位不明",
      images: hasImages ? images.map(({ id, data, projection: view }) => ({ id, data, projection: view })) : undefined,
    };
  }
  // A review belongs to one exact request snapshot, never to subsequently edited state.
  function acceptStudyReview(statusCode: number, data: { code?: string; studyReview?: StudyReview }, input: AnalyzeInput, version: number, turn?: ChatTurn) {
    const candidate = data.studyReview;
    const confirmation = statusCode === 409 && data.code === "STUDY_CONFIRMATION_REQUIRED";
    const rejection = statusCode === 422 && ["IMAGE_NOT_SUPPORTED", "IMAGE_UNREADABLE", "STUDY_MISMATCH"].includes(data.code ?? "");
    if ((!confirmation && !rejection) || !candidate || typeof candidate.reason !== "string" || !Array.isArray(candidate.images)) return false;
    const validImages = candidate.images.every((image) => image &&
      [image.id, image.bodyPart, image.anatomy, image.projection, image.laterality, image.reason].every((value) => typeof value === "string") &&
      [image.ordinaryRadiograph, image.readable].every((value) => value === true || value === false || value === null) && typeof image.needsConfirmation === "boolean");
    if (!validImages) return false;
    const inputIds = input.images?.map((image) => image.id) ?? [];
    const reviewIds = candidate.images.map((image) => image.id);
    const complete = inputIds.length > 0 && inputIds.length === reviewIds.length && new Set(reviewIds).size === inputIds.length && inputIds.every((id) => reviewIds.includes(id));
    const canConfirm = confirmation && candidate.status === "needs_confirmation" && complete && candidate.images.every((image) => image.ordinaryRadiograph === true && image.readable === true);
    const suggested = candidate.suggestedStudy;
    const suggestedStudy = suggested && [suggested.bodyPart, suggested.anatomy, suggested.laterality].every((value) => typeof value === "string") ? suggested : undefined;
    const review: StudyReview = {
      ...candidate, suggestedStudy, status: canConfirm ? "needs_confirmation" : "rejected",
      reason: confirmation && !canConfirm ? "核对记录不完整，或类别与可读性尚未明确，不能通过确认继续。请修改资料后重新提交。" : candidate.reason,
    };
    setChatError(""); setError("");
    setTab("findings"); setInspectorOpen(true);
    setStudyConfirmed(false); setPendingReview({ review, input, version, turn });
    setRunOutcome(canConfirm ? "confirmation" : "rejected");
    return true;
  }
  function finishAnalysis(result: Analysis) {
    const generated = splitDraft(result.report.draft);
    // Preserve accepted replies and manual edits across a full-film run.
    if (!draftModified) setDraftSections(generated);
    else if (!analysis) setDraftSections(current => ({
      findings: [generated.findings, current.findings].filter(Boolean).join("\n\n"),
      impression: [generated.impression, current.impression].filter(Boolean).join("\n\n"),
      limitations: [generated.limitations, current.limitations].filter(Boolean).join("\n\n"),
    }));
    const trace = result.collaboration;
    setMessages(current => [...current.filter(message => !message.analysisSummary), {
      role: "assistant", analysisSummary: true, content: result.report.summary, model: result.model,
      usesImage: trace?.review.usesImage ?? hasImages,
      review: trace && !trace.isDemo ? { initial: trace.initial.summary, review: trace.review.agreements.join("；") || result.report.summary } : undefined,
    }]);
    setAnalysis(result); setCheckedItems([]); setReviewed(false); setPdfError("");
    setTab("conversation"); setRunOutcome("complete"); setSupplementaryOpen(false);
  }
  async function submitAnalysis(input: AnalyzeInput) {
    if (activeController.current) return;
    setRetryAnalysis(null);
    setTab("conversation"); setInspectorOpen(true); setDraftEditing(false);
    setProgress([]); setElapsedMs(0); setPendingReview(null); setError(""); setChatError("");
    setStudyConfirmed(input.studyConfirmed === true); setInputNotice(""); setLoading(true); setRunOutcome("running");

    // eslint-disable-next-line react-hooks/purity -- Elapsed time starts in the submit handler.
    runStartedAt.current = performance.now();
    const version = ++requestVersion.current;
    const controller = new AbortController(); activeController.current = controller;
    let timedOut = false;
    let receivedResponse = false;
    // A hard ceiling also covers a connection that never closes after a terminal event.
    const timeout = window.setTimeout(() => { timedOut = true; controller.abort(); }, 600_000);
    const current = () => !controller.signal.aborted && requestVersion.current === version;
    try {
      const body = JSON.stringify(input);
      checkAnalysisBody(body, analysisBodyLimit);
      setChatRequest(null);
      setMessages(current => current.some(message => message.caseSubmission) ? current : [...current, {
        role: "user", caseSubmission: true, content: input.clinicalContext.trim() ? input.clinicalContext : (input.images?.length ? "已提交影像。" : "已提交医师所见。"),
      }]);
      const response = await request("/api/analyze", { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/x-ndjson" }, body, signal: controller.signal });
      receivedResponse = true;
      if (!current()) { controller.signal.throwIfAborted(); return; }
      const contentType = response.headers.get("content-type") || "";
      if (!response.ok && (response.status === 401 || response.status === 413 || !contentType.includes("json"))) {
        void response.body?.cancel().catch(() => {});
        throw analysisHttpError(response.status);
      }
      if (contentType.includes("application/x-ndjson")) {
        if (!response.body) throw new AnalysisRequestError("服务端未返回分析进度或结果，请重试。", true);
        const reader = response.body.getReader();
        const decoder = new TextDecoder("utf-8", { fatal: true });
        let buffer = "", bytes = 0, events = 0;
        type Terminal = { type: "result"; analysis: Analysis } | { type: "error"; error: string; code?: string; status?: number; studyReview?: StudyReview };
        let terminal: Terminal | null = null;
        const parseLine = (line: string) => {
          if (!line.trim()) return;
          if (line.length > 1048576 || ++events > 100) throw new Error("处理流超出读取范围，请重试。");
          if (terminal) throw new Error("处理流在结束事件后仍含数据，未采用本次结果。");
          const event = JSON.parse(line);
          if (!event || typeof event !== "object") throw new Error("处理流格式不完整，请重试。");
          if (event.type === "progress" && isProgress(event.progress)) {
            if (current()) setProgress((previous) => [...previous.filter((item) => item.stage !== event.progress.stage), { ...event.progress, model: event.progress.model ?? previous.find((item) => item.stage === event.progress.stage)?.model }]);
          } else if (event.type === "result") {
            assertAnalysis(event.analysis, input); terminal = event;
          } else if (event.type === "error" && typeof event.error === "string") terminal = event;
          else throw new Error("无法读取处理阶段，未采用本次结果。");
        };
        const abortReader = () => { void reader.cancel().catch(() => {}); };
        controller.signal.addEventListener("abort", abortReader, { once: true });
        try {
          while (true) {
            const { value, done } = await reader.read();
            if (!current()) break;
            if (done) { buffer += decoder.decode(); if (buffer.trim()) parseLine(buffer); break; }
            bytes += value.byteLength;
            if (bytes > 2 * 1024 * 1024) throw new Error("处理流超过 2 MiB，已停止读取，请重试。");
            buffer += decoder.decode(value, { stream: true });
            let newline;
            while ((newline = buffer.indexOf("\n")) !== -1) { parseLine(buffer.slice(0, newline)); buffer = buffer.slice(newline + 1); }
            if (buffer.length > 1048576) throw new Error("单条阶段消息过长，已停止读取。");
          }
        } finally {
          controller.signal.removeEventListener("abort", abortReader);
          await reader.cancel().catch(() => {}); reader.releaseLock();
        }
        if (timedOut) throw new Error("等待超过 10 分钟，连接已结束，请稍后重试。");
        if (!current()) return;
        // Wait for a clean EOF. A terminal payload alone is not a completed stream.
        const finalEvent = terminal as Terminal | null;
        if (!finalEvent) throw new AnalysisRequestError("连接已结束，未收到最终结果。请重试本次分析。", true);
        if (finalEvent.type === "error") {
          const { code, status, error: detail } = finalEvent;
          const studyStatus = code === "STUDY_CONFIRMATION_REQUIRED" ? 409 : 422;
          if (finalEvent.studyReview && acceptStudyReview(status ?? studyStatus, finalEvent, input, version)) return;
          if (!code && (!status || status === 400) && /重试|稍后再试/.test(detail)) throw new AnalysisRequestError(detail, true);
          throw analysisHttpError(status ?? 400, detail || "本次处理未完成。", code);
        }
        if (!response.ok) throw new Error("本次处理响应失败，未采用报告。");
        finishAnalysis(finalEvent.analysis);
      } else {
        // Compatibility with JSON servers; no inferred stage or provider-call success.
        const data = await readBoundedJSON(response, controller.signal).catch(error => {
          if (!response.ok && !controller.signal.aborted) throw analysisHttpError(response.status);
          throw error;
        }) as Analysis & { error?: string; code?: string; studyReview?: StudyReview };
        if (!current()) return;
        if (!response.ok) {
          if (data && acceptStudyReview(response.status, data, input, version)) return;
          throw analysisHttpError(response.status, data?.error, data?.code);
        }
        assertAnalysis(data, input);
        finishAnalysis(data);
      }
    } catch (err) {
      if (requestVersion.current !== version || controller.signal.aborted && !timedOut) return;
      setRunOutcome("error");
      const failure = timedOut ? new AnalysisRequestError("等待超过 10 分钟，连接已结束，请稍后重试。", true) : analysisFailure(err, receivedResponse);
      setError(failure.message);
      if (failure.retryable) setRetryAnalysis({ input, version });
    } finally {
      window.clearTimeout(timeout);
      if (requestVersion.current === version) { setLoading(false); setElapsedMs(performance.now() - runStartedAt.current); activeController.current = null; }
    }
  }
  function cancelAnalysis() {
    setRetryAnalysis(null);
    requestVersion.current += 1; activeController.current?.abort(); activeController.current = null;

    setLoading(false); setRunOutcome("cancelled"); setElapsedMs(performance.now() - runStartedAt.current);
    setInputNotice("本次分析已取消，未生成报告。可核实资料后重新提交。");
  }
  async function analyze() {
    if (busy || statusLoading) return;
    if (actionBlocker) {
      if (actionBlocker.target === "review") {
        setTab("findings"); setInspectorOpen(true);
        window.requestAnimationFrame(() => {
          const region = studyReviewRegion.current;
          focusInput(region?.querySelector<HTMLElement>("select:not(:disabled), input:not(:disabled), button:not(:disabled)") ?? region);
        });
      } else if (actionBlocker.target === "configuration") {
        setTab("details");
        window.requestAnimationFrame(() => focusInput(configurationButton.current));
      } else if (actionBlocker.target === "consent") {
        if (tab === "conversation") {
          setShowConsent(true);
          window.requestAnimationFrame(() => chatConsent.current?.focus());
        } else focusInput(consentInput.current);
      }
      else revealSupplementary(actionBlocker.target);
      return;
    }
    if (canAnalyze) await submitAnalysis(payload());
  }
  function confirmStudy(selection: StudySelection, projections: { id: string; projection: string }[]) {
    if (!pendingReview || pendingReview.review.status !== "needs_confirmation" || pendingReview.version !== requestVersion.current || busy || !consent) return;
    const nextPart = selection.bodyPart as BodyPart;
    const nextProfile = RADIOGRAPHY_PROFILES[nextPart];
    const nextAnatomy = selection.anatomy.trim();
    const sides = LATERALITY_OPTIONS.filter((side) => nextProfile?.laterality ? side !== "不适用" : side === "不适用" || side === "不明");
    if (!BODY_PARTS.includes(nextPart) || nextPart === "部位不明" || !nextProfile || !sides.includes(selection.laterality as (typeof LATERALITY_OPTIONS)[number]) || nextAnatomy.length > 40 ||
      (nextProfile.allowCustomAnatomy ? !nextAnatomy || ["不明", "未知", "部位不明", "其他", "其他部位"].includes(nextAnatomy) : nextAnatomy !== "不明" && !nextProfile.anatomies.includes(nextAnatomy))) {
      setError("请核实检查部位、具体部位与左右侧，再确认继续。"); return;
    }
    const originalImages = pendingReview.input.images ?? [];
    const views = new Map(projections.map((image) => [image.id, image.projection]));
    if (!originalImages.length || projections.length !== originalImages.length || views.size !== originalImages.length || originalImages.some((image) => !views.has(image.id)) || projections.some((image) => !nextProfile.projections.includes(image.projection))) {
      setError("逐图体位与本次上传资料不一致，请返回修改资料后重新提交。"); return;
    }
    const confirmedImages = originalImages.map((image) => ({ ...image, projection: views.get(image.id)! }));
    const nextProjection = selection.bodyPart === pendingReview.input.bodyPart ? pendingReview.input.projection : "体位不明";
    const input: AnalyzeInput = { ...pendingReview.input, ...selection, anatomy: nextAnatomy, projection: nextProjection, images: confirmedImages, studyConfirmed: true, autoDetectStudy: false };
    setBodyPart(nextPart); setProjection(nextProjection); setAnatomy(nextAnatomy === "不明" ? "" : nextAnatomy);
    setLaterality(selection.laterality as (typeof LATERALITY_OPTIONS)[number]);
    setImages((current) => current.map((image) => ({ ...image, projection: views.get(image.id) ?? image.projection })));
    // Pass callback values directly: React state above is not synchronously updated.
    if (pendingReview.turn) void submitChat(input, pendingReview.turn);
    else void submitAnalysis(input);
  }
  function dismissStudyReview() {
    clearResult(); setConsent(false);
    setConsentNotice("已返回修改检查资料，请重新确认授权。");
    setInputNotice("请核实并修改检查资料，重新确认授权后提交。");
    revealSupplementary("body-part");
  }
  function selectReadingAction(action: ReadingAction) {
    if (busy || statusLoading) return;
    if (action === "教学引导") {
      setTeaching(!teaching);
      setActionHint(teaching ? null : action);
    } else if (!hasImages) {
      setActionHint(action);
    } else {
      setActionHint(null);
      setSelectRegionRequest(n => n + 1);
    }
  }
  function sendChat(lessonQuestion?: string) {
    if (busy || statusLoading) return;
    if (!hasImages) { setActionHint(teaching ? "教学引导" : "上传影像"); return; }
    if (composingHistory) { if (!historySent) void analyze(); return; }
    const content = (lessonQuestion ?? chatInput).trim();
    if (!content) return;
    if (actionBlocker) {
      if (lessonQuestion) setChatInput(lessonQuestion);
      void analyze(); return;
    }
    setActionHint(null);
    const base = payload();
    const input: AnalyzeInput = resolvedStudy ? {
      ...base, bodyPart: resolvedStudy.bodyPart, anatomy: resolvedStudy.anatomy, laterality: resolvedStudy.laterality,
      projection: resolvedStudy.projection, autoDetectStudy: false,
      images: base.images?.map(image => ({ ...image, projection: resolvedStudy.images.find(entry => entry.id === image.id)?.projection ?? image.projection })),
    } : base;
    void submitChat(input, {
      intent: teaching ? "teach" : "ask",
      question: { role: "user", content, region: region ?? undefined, imageIndex: region ? imageIndex : undefined, unanswered: true },
    });
  }
  async function submitChat(input: AnalyzeInput, turn: ChatTurn) {
    if (activeController.current) return;
    const selection = turn.question.region;
    const source = images.find(image => image.id === selection?.imageId);
    if (selection && !source) { setChatError("请选择本次检查中的影像区域。"); return; }
    const resumed = messages.at(-1) === turn.question;
    const history = resumed ? messages : [...messages, turn.question];
    const body: ChatInput = {
      ...input, intent: turn.intent,
      region: selection && source ? { id: selection.id, imageId: selection.imageId, ...normalizeRegion(selection, source) } : undefined,
      messages: history.filter(message => !message.caseSubmission && (!message.unanswered || message === turn.question))
        .slice(-16).map(({ role, content }) => ({ role, content: content.slice(0, 6000) })),
      reportContext: analysis || draft ? JSON.stringify({
        draft, summary: analysis?.report.summary, findings: analysis?.report.findings,
        differentials: analysis?.report.differentials, collaboration: analysis?.collaboration,
      }).slice(0, 20000) : undefined,
    };
    setTab("conversation"); setPendingReview(null); setStudyConfirmed(input.studyConfirmed === true);
    setMessages(history); setChatRequest({ input, turn }); setChatLoading(true); setChatError(""); setInputNotice(""); setError("");
    if (!resumed) setChatInput("");
    const version = ++requestVersion.current;
    const controller = new AbortController(); activeController.current = controller;
    let receivedResponse = false;
    let timedOut = false;
    const timeout = window.setTimeout(() => { timedOut = true; controller.abort(); }, 600_000);
    try {
      const response = await request("/api/chat", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: controller.signal });
      receivedResponse = true;
      const data = await readBoundedJSON(response, controller.signal).catch(cause => {
        if (!response.ok && !controller.signal.aborted) throw analysisHttpError(response.status);
        throw cause;
      }) as ChatResult & { error?: string; code?: string; studyReview?: StudyReview };
      if (requestVersion.current !== version) return;
      controller.signal.throwIfAborted();
      if (!response.ok) {
        if (acceptStudyReview(response.status, data, input, version, turn)) {
          setChatRequest(null); setProgress([]); setElapsedMs(0); return;
        }
        throw analysisHttpError(response.status, data.error, data.code);
      }
      if (!data.reply?.trim()) throw new AnalysisRequestError("未收到回答，请重试。", true);
      if (data.study) setChatStudy(data.study);
      setChatRequest(null);
      setMessages([...history.slice(0, -1), { ...turn.question, unanswered: false }, {
        role: "assistant", content: data.reply, model: data.model, usesImage: data.usesImage,
        region: selection, imageIndex: turn.question.imageIndex,
        review: data.initial ? {
          initial: data.initial.model + " · " + data.initial.summary,
          review: data.model + (data.usesImage ? " · " : "（文字复核） · ") + (data.reply.match(/^[^。！？\n]*[。！？]?/)?.[0] || data.reply),
        } : undefined,
      }]);
    } catch (err) {
      if (requestVersion.current !== version || (controller.signal.aborted && !timedOut)) return;
      const failure = timedOut ? new AnalysisRequestError("等待提问回复超过 10 分钟，请稍后重试。", true) : analysisFailure(err, receivedResponse);
      setChatError(failure.message.replace("全片分析", "提问").replace("读取分析结果", "读取提问回复"));
      if (!failure.retryable) setChatRequest(null);
    } finally {
      window.clearTimeout(timeout);
      if (requestVersion.current === version) { setChatLoading(false); activeController.current = null; }
    }
  }
  function cancelChat() {
    requestVersion.current += 1; activeController.current?.abort(); activeController.current = null;
    setInputNotice("本次提问已取消。"); setChatLoading(false);
  }
  function addReply(index: number) {
    const reply = messages[index];
    if (reply?.role !== "assistant" || reply.added || busy) return;
    const prefix = reply.region ? `图 ${reply.imageIndex} · 圈选 ${reply.region.id}｜` : "";
    const findings = [hasDraft ? draftSections.findings : observations, prefix + reply.content].filter(Boolean).join("\n\n");
    setDraftSections({ ...draftSections, findings });
    setDraftModified(true); setReviewed(false); setPdfError(""); setCheckedItems([]);
    setMessages(current => current.map((message, i) => i === index ? { ...message, added: true } : message));
  }
  async function exportPdf() {
    if (pdfExporting || !draft.trim()) return;
    const version = requestVersion.current;
    setPdfExporting(true); setPdfError("");
    try {
      const { downloadReportPdf } = await import("@/lib/report-pdf");
      await downloadReportPdf({
        generatedAt: displayTime(analysis?.generatedAt ?? new Date().toISOString()),
        metadata: [
          { label: "检查部位", value: [displayStudy.bodyPart, displayStudy.anatomy, displayStudy.laterality].join(" · ") },
          { label: "体位", value: projectionLabel(displayStudy.projection) },
          { label: "输入", value: hasImages ? `${displayImages.length} 张影像与文字` : "仅人工文字，未读取影像像素" },
          ...displayImages.map((image, index) => ({ label: `影像 ${index + 1}`, value: `${projectionLabel(image.projection)} · ${image.width} × ${image.height} px${image.redacted ? " · 已应用本地遮盖" : ""}` })),
        ],
        draft: { ...draftSections }, reviewed,
        priorities: reviewPriorities.map(item => item.text), limitations: analysis?.report.limitations ?? [],
        references: analysis?.report.references ?? [],
      }, () => requestVersion.current === version, saveFile);
    } catch (cause) { if (version === requestVersion.current) setPdfError(cause instanceof Error ? cause.message : "PDF 导出失败，请重试或导出 TXT。"); }
    finally { setPdfExporting(false); }
  }
  async function exportReport() {
    if (!draft.trim()) return;
    const report = analysis?.report ?? { priorityReview: reviewItems, questions: [], limitations: [], references: [] };
    const trace = analysis?.collaboration;
    const collaborationText = trace ? ["", "【初读与复核记录】", trace.isDemo ? "预设文本协作示例，未调用模型、未分析影像。" : "以下保留两阶段输出，不代表独立诊断或临床验证。", `初读模型：${trace.initial.model}`, `初读输入：${trace.isDemo ? "预设文本" : imageInputLabel(hasImages, trace.initial.usesImage)}`, `初读总结：${trace.initial.summary}`, "初读质量限制：", ...trace.initial.quality.map((item) => `· ${item}`), "初读观察：", ...trace.initial.findings.map((item) => `· ${item.region}：${item.observation}\n  依据：${item.basis}\n  待核实：${item.uncertainty}`), "初读局限：", ...trace.initial.limitations.map((item) => `· ${item}`), `复核模型：${trace.review.model}`, `复核输入：${trace.isDemo ? "预设文本" : imageInputLabel(hasImages, trace.review.usesImage)}`, "一致意见（不等于事实已证实）：", ...trace.review.agreements.map((item) => `· ${item}`), "分歧与处理建议：", ...(trace.review.disagreements.length ? trace.review.disagreements.map((item) => `· ${item.topic}\n  初读：${item.initial}\n  复核：${item.review}\n  人工核实：${item.action}`) : ["未列出分歧，不代表结果正确。"]), "仍无法确定：", ...trace.review.unresolved.map((item) => `· ${item}`)] : [];
    const content = ["普通 X 光辅助阅片记录", "阅片搭子 · 教学科研原型", "", `运行模式：${!analysis ? "对话整理" : analysis.mode === "demo" ? "预设文本示例，未进行图像推理" : "实时模型辅助分析"}`, `模型：${analysis?.model ?? [...new Set(messages.filter(m => m.added).map(m => m.model))].join("、")}`, `生成时间：${displayTime(analysis?.generatedAt ?? new Date().toISOString())}`, `检查部位：${displayStudy.bodyPart}`, `具体部位：${displayStudy.anatomy}`, `左右侧：${displayStudy.laterality}`, `检查整体体位：${projectionLabel(displayStudy.projection)}`, `检查资料来源：${resolvedStudy?.source === "model" ? "模型自动识别，仍需医师核实" : "用户提供资料"}`, `部位确认：${studyConfirmed ? "用户已核对并确认检查资料（不代表模型核对正确）" : "未经过额外人工部位确认"}`, `输入方式：${hasImages ? `${images.length} 张影像与文字` : "仅人工观察文字，未读取影像像素"}`, ...displayImages.map((image, index) => `影像 ${index + 1}（${image.id}）：${projectionLabel(image.projection)}，处理尺寸 ${image.width} × ${image.height} px${image.sourceFormat === "dicom" ? "，DICOM 在本地解码并重绘为 JPEG" : ""}`), `人工复核状态：${reviewed ? "用户已勾选人工复核（不代表医师签署）" : "尚未人工复核"}`, "", "【报告草稿】", draft, ...collaborationText, "", "【优先复核】", ...report.priorityReview.map((item) => `· ${item}`), "", "【待使用者补充的信息】", ...report.questions.map((item) => `· ${item}`), "", "【局限与不确定性】", ...report.limitations.map((item) => `· ${item}`), "", "【参考资料】", ...report.references.map((item) => `${item.title}\n${item.url}\n${item.note}`), "", "本文件为教学科研辅助内容，不构成正式影像报告或诊断结论。最终判断须由具备资质的医师完成。"].join("\n");
    const filename = `阅片搭子_${analysis?.mode === "demo" ? "教学示例" : "辅助报告"}_${new Date().toISOString().slice(0, 10)}.txt`;
    const version = requestVersion.current;
    setPdfError("");
    try {
      await saveFile(filename, new TextEncoder().encode("\ufeff" + content));
    } catch (cause) {
      if (version === requestVersion.current) setPdfError(cause instanceof Error ? cause.message : "TXT 导出失败，请重试。");
    }
  }
  const selectionRequired = bodyPart === "部位不明" && !hasImages;
  const customAnatomyRequired = Boolean(profile.allowCustomAnatomy) && (!anatomy.trim() || ["不明", "未知", "部位不明", "其他", "其他部位"].includes(anatomy.trim()));
  const canAnalyze = !pendingReview && !selectionRequired && !customAnatomyRequired && !busy && !statusLoading && !statusError && status.configured && (hasImages || Boolean(observations.trim())) && consent;
  const actionBlocker = pendingReview
    ? { target: "review", message: pendingReview.review.status === "needs_confirmation" ? "请在“AI 分析”中核对检查资料，再确认继续。" : "本次资料未通过核对，请在“AI 分析”中查看原因并返回修改。" }
    : statusError ? { target: "configuration", message: "无法读取模型配置，请点击上方刷新按钮重试。" }
    : !status.configured ? { target: "configuration", message: "模型尚未配置，请联系管理员；配置后可刷新状态。" }
    : selectionRequired ? { target: "body-part", message: "请上传影像；仅整理文字时，须先选择检查部位并填写人工观察。" }
    : customAnatomyRequired ? { target: "anatomy", message: "已选择其他部位，请填写具体解剖部位。" }
    : !hasImages && !observations.trim() ? { target: "observations", message: "未上传影像，请填写需要整理的人工观察。" }
    : !consent ? { target: "consent", message: "请勾选资料使用授权，再开始分析或整理医师所见。" }
    : null;
  const actionReadiness = loading ? "正在分析，可随时取消本次请求。"
    : chatLoading ? "正在生成追问回复，请等待完成后再提交。"
    : processing ? "正在本地处理影像，完成后即可继续。"
    : exampleLoading || pendingExampleFile ? "正在载入公开示例，请等待图片处理完成。"
    : statusLoading ? "正在读取模型配置，请稍候。"
    : actionBlocker ? `${!consent && consentNotice ? `${consentNotice} ` : ""}${actionBlocker.message}`
    : hasImages ? "资料已就绪，可开始 AI 辅助分析；补充信息可选。" : "资料已就绪，将仅整理人工观察，不读取影像。";
  const analyzeLabel = pendingReview ? (pendingReview.review.status === "needs_confirmation" ? "去核对检查资料" : "查看资料问题") : statusLoading ? "读取模型配置中" : processing ? "正在处理影像" : exampleLoading || pendingExampleFile ? "正在载入示例" : chatLoading ? "正在生成回复" : statusError ? "检查配置状态" : !status.configured ? "查看模型配置" : hasImages ? "开始 AI 辅助分析" : "整理医师所见";

  const reviewItems = analysis ? reviewPriorities.map(item => item.text) : hasImages ? ["核对投照体位", "检查影像可见范围"] : [];
  const studyLabel = displayStudy.bodyPart === "部位不明" ? undefined
    : displayStudy.anatomy === "不明" ? displayStudy.bodyPart : displayStudy.anatomy || displayStudy.bodyPart;
  const studyCaption = [studyLabel, displayStudy.projection === "体位不明" ? "" : displayStudy.projection].filter(Boolean).join(" · ");
  const lastStage = progress.at(-1);
  const failureProgress = lastStage
    ? `最后收到的进度为“${lastStage.label}”（${lastStage.status === "done" ? "已完成" : "进行中"}）。`
    : "尚未收到服务端的处理进度。";
  const analysisErrorPanel = error && <div className="study-request-error">
    <div role="alert"><strong>全片分析未完成</strong><p>{error}</p>
      {runOutcome === "error" && <p>{failureProgress}</p>}
    </div>
    {retryAnalysis && <button type="button" className="secondary-button" disabled={!canAnalyze} onClick={() => {
      if (canAnalyze && retryAnalysis.version === requestVersion.current) void submitAnalysis(retryAnalysis.input);
    }}><RotateCcw size={15} aria-hidden="true"/>重试本次分析</button>}
  </div>;

  return (
    <div className={`studio-workbench${inspectorOpen ? "" : " inspector-hidden"}`} ref={workbenchRoot}>
      <header className="studio-titlebar" inert={helpOpen}>
        <div className="studio-identity"><BrandLink><ScanLine size={17} aria-hidden="true"/><strong>阅片搭子</strong></BrandLink></div>
        <div className="studio-title-actions">
          <ModelWorkflow hasImages={hasImages} models={models} pipeline={status.pipeline ?? "single"} loading={statusLoading} failed={Boolean(statusError)} reason={status.reason} progress={progress} outcome={runOutcome}/>
          <button className="guide-button" aria-label="使用说明" title="使用说明" onClick={() => setHelpOpen(true)}><CircleHelp size={17}/></button>
          {sessionControls}
          <button className="studio-inspector-toggle" aria-controls="studio-inspector" aria-expanded={inspectorOpen}
            aria-label={inspectorOpen ? "收起侧栏" : "展开侧栏"} title={inspectorOpen ? "收起侧栏" : "展开侧栏"}
            onClick={() => setInspectorOpen(!inspectorOpen)}><PanelRight size={19}/></button>
        </div>
      </header>
      <main id="workspace" className="studio-body" inert={helpOpen}>
        <section className="studio-imaging" aria-label="影像序列与阅片区">
          <RadiographUploader key={caseRevision} value={images} onChange={changeImages} projections={profile.projections}
            caseHasWork={caseHasWork} onNewCase={() => resetCase()}
            onError={setUploadError} onProcessingChange={changeProcessing} onSelectExample={loadExample} exampleTriggerRef={exampleTrigger}
            region={region} onRegionChange={handleRegionChange} locateRegion={locateRegion} selectRegionRequest={selectRegionRequest}
            examplesDisabled={busy} studyLabel={studyLabel} studyProjection={displayStudy.projection}/>
          {(exampleLoading || uploadError) && <p className="studio-image-notice" role={uploadError ? "alert" : "status"}>{uploadError || "正在载入公开示例…"}</p>}
        </section>
        <aside id="studio-inspector" aria-label="检查侧栏" className="studio-inspector" hidden={!inspectorOpen}>
          {tab === "conversation" ? <>
            <div className="reading-header">
              <h2>阅片助手</h2>
              <button aria-label="报告" onClick={() => setTab("draft")}><FileText size={16}/>报告{hasDraft && <span className="reading-draft-dot"/>}</button>
              <details className="reading-more" onBlur={event => {
                if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false;
              }} onKeyDown={event => { if (event.key === "Escape") event.currentTarget.open = false; }}>
                <summary aria-label="更多操作" title="更多操作"><Ellipsis size={19}/></summary>
                <div>
                  <button onClick={supplementInputs}>补充病史</button>
                  {(analysis || pendingReview || loading || error) && <button onClick={() => setTab("findings")}>{pendingReview ? "核对资料" : "分析详情"}</button>}
                  <button onClick={() => setHelpOpen(true)}>使用说明</button>
                </div>
              </details>
            </div>
            <button type="button" className="reading-case" aria-label="病例资料" onClick={() => setTab("details")}>
              <span>{[studyCaption, hasImages ? `${images.length} 张影像` : "病例资料", !composingHistory && clinicalContext.trim() ? `病史：${clinicalContext}` : ""].filter(Boolean).join(" · ")}</span><ChevronDown size={16}/>
            </button>
            <ReadingChat messages={messages} composingHistory={composingHistory} historySent={historySent} onEditHistory={supplementInputs}
              input={composingHistory ? (historySent ? "" : clinicalContext) : chatInput}
              onInput={composingHistory ? editClinicalContext : setChatInput} region={region} imageIndex={imageIndex}
              onAction={selectReadingAction} onSend={() => sendChat()}
              onAttach={() => workbenchRoot.current?.querySelector<HTMLInputElement>(".ru-file-input")?.click()}
              teaching={teaching} actionHint={actionHint}
              onTeachingQuestion={sendChat} onExample={() => exampleTrigger.current?.click()} onClearRegion={() => setRegion(null)}
              onLocate={selected => setLocateRegion(current => ({ region: selected, revision: (current?.revision ?? 0) + 1 }))}
              onAdd={addReply} onDetails={() => setTab("findings")} busy={busy || statusLoading} hasImages={hasImages}
              footer={showConsent && !consent && <label className="reading-consent">
                <input ref={chatConsent} type="checkbox" checked={consent} onChange={event => { setConsent(event.target.checked); setConsentNotice(""); }}/>
                <span>{consentNotice && `${consentNotice} `}本次尚未发送。我确认教学资料已获授权并脱敏，同意发送至 {destination} 处理，结果交由医师复核。勾选后请再次提交。</span>
              </label>}>
              {pendingReview && <button className="secondary-button" onClick={() => setTab("findings")}>核对检查资料</button>}
              {analysisErrorPanel}
              {chatError && <p className="error-message" role="alert">{chatError}</p>}
              {chatRequest && !busy && !pendingReview && <button type="button" className="secondary-button" disabled={!canAnalyze}
                onClick={() => void submitChat(chatRequest.input, chatRequest.turn)}>重试本次提问</button>}
              {historySent && !analysis && !busy && !pendingReview && !error && (runOutcome === "cancelled" || runOutcome === "error") &&
                <button type="button" className="secondary-button" onClick={() => void analyze()}>重新分析</button>}
              {inputNotice && <p role="status" className="reading-notice">{inputNotice}</p>}
              {(loading || (error && runOutcome === "error")) && <RunProgress progress={progress} outcome={runOutcome} elapsedMs={elapsedMs} compact/>}
              {(chatLoading || loading) && <div className="reading-wait" role="status"><LoaderCircle size={14} className="spin"/>{loading ? "正在分析全片…" : "正在核对资料并生成回答…"}
                <button onClick={loading ? cancelAnalysis : cancelChat}>{loading ? "取消分析" : "取消提问"}</button>
              </div>}
            </ReadingChat>
          </> : <button className="reading-back" onClick={() => setTab("conversation")}><ChevronLeft size={16}/>返回阅片助手</button>}
          <section id="details-panel" aria-label="病例资料" className="studio-panel" hidden={tab !== "details"}>
            <div className="studio-panel-heading"><div><h2>病例资料</h2>{studyCaption && <p>{studyCaption}</p>}</div></div>
            <div className="studio-panel-content">
              {(statusError || !statusLoading && !status.configured) && <div className="studio-connection" role="status">
                <span>{statusError ? "模型连接状态待确认" : "模型尚未配置"}</span>
                <button ref={configurationButton} aria-label="刷新模型配置状态" title="刷新模型配置状态" onClick={() => void fetchStatus()} disabled={busy || statusLoading}><RotateCcw size={14}/></button>
              </div>}
              <details className="supplementary-details" ref={supplementaryDetails} open={supplementaryOpen} onToggle={(event) => setSupplementaryOpen(event.currentTarget.open)}>
                <summary className="supplementary-summary"><span><strong>检查信息与临床资料{hasImages ? "（选填）" : ""}</strong>{!supplementaryOpen && <small>{supplementarySummary}</small>}</span><ChevronDown size={16} aria-hidden="true"/></summary>
              <div className="supplementary-content">
              <fieldset className="exam-fields">
                <legend>检查部位与体位</legend>
                {images.some((image) => image.studyHints) && <div className="dicom-study-hints" role="note"><strong>DICOM 文件中的检查提示</strong>{images.map((image, index) => image.studyHints && <p key={image.id}>影像 {index + 1}：{[image.studyHints.bodyPart, image.studyHints.anatomy, image.studyHints.laterality, image.studyHints.projection].filter(Boolean).join(" · ") || "未提供可用提示"}</p>)}<small>提示仅供核实，不自动视为已确认部位；仍以本次影像核对为准。</small></div>}

                <div className="field-row">
                  <label className="field-label" htmlFor="body-part">检查部位<div className="select-wrap"><select id="body-part" value={bodyPart} disabled={processing} onChange={(event) => changeBodyPart(event.target.value as BodyPart)}>{BODY_PARTS.map((item) => <option key={item} value={item}>{item === "部位不明" ? "自动识别（上传影像后）" : item}</option>)}</select><ChevronDown size={13} aria-hidden="true"/></div></label>
                  <label className="field-label" htmlFor="anatomy">具体部位{profile.allowCustomAnatomy ? <input id="anatomy" value={anatomy} disabled={processing} maxLength={40} placeholder="填写具体解剖部位，最多 40 字" onChange={(event) => editInput(setAnatomy, event.target.value)}/> : <div className="select-wrap"><select id="anatomy" value={anatomy} disabled={processing || bodyPart === "部位不明"} onChange={(event) => editInput(setAnatomy, event.target.value)}><option value="">{bodyPart === "部位不明" ? "随影像识别" : "待核实"}</option>{profile.anatomies.map((item) => <option key={item}>{item}</option>)}</select><ChevronDown size={13} aria-hidden="true"/></div>}</label>
                </div>
                <div className="field-row">
                  <label className="field-label" htmlFor="laterality">左右侧<div className="select-wrap"><select id="laterality" value={laterality} disabled={processing} onChange={(event) => { invalidateInput(); setLaterality(event.target.value as (typeof LATERALITY_OPTIONS)[number]); }}>{lateralities.map((item) => <option key={item} value={item}>{item === "不明" ? "自动识别 / 未提供" : item}</option>)}</select><ChevronDown size={13} aria-hidden="true"/></div></label>
                  <label className="field-label" htmlFor="exam-projection">检查整体体位<div className="select-wrap"><select id="exam-projection" value={projection} disabled={processing} onChange={(event) => editInput(setProjection, event.target.value)}>{profile.projections.map((item) => <option key={item} value={item}>{projectionLabel(item, true)}</option>)}</select><ChevronDown size={13} aria-hidden="true"/></div></label>
                </div>

              </fieldset>
              <div className="card clinical-card" id="clinical-information">
                <div className="card-toolbar"><span><ClipboardCheck size={16}/>临床资料</span></div>
                <div className="clinical-fields">
                  <label className="field-label" htmlFor="clinical-context">症状与病史<textarea id="clinical-context" value={clinicalContext} rows={3} maxLength={3000} onChange={(event) => editClinicalContext(event.target.value)} placeholder="填写症状、病程、相关病史及检查目的。请勿填写姓名、住院号等个人信息。"/></label>
                  <label className="field-label" htmlFor="observations">医师初步所见<textarea id="observations" value={observations} rows={4} maxLength={4000} onChange={(event) => editInput(setObservations, event.target.value)} placeholder={hasImages ? "记录您已注意到的位置、范围、形态、密度变化等征象，可留空。" : "未上传影像时，请填写需要整理的人工观察；模型不会自行读取或补全影像征象。"}/></label>
                  <label className="field-label"><span className="clinical-section-title">需重点关注的问题</span><span className="optional">选填</span><input value={question} maxLength={1000} onChange={(event) => editInput(setQuestion, event.target.value)} placeholder="例如：哪些影像细节需要进一步确认？"/></label>
                </div>
              </div>
              </div>
              </details>
              <div className="input-action-bar">
              <ul className="completeness-chips" aria-label="资料填写情况">{completeness.map((item) => <li key={item.label} className={item.present ? "present" : "missing"}>{item.present ? <Check size={12} aria-hidden="true"/> : <span className="presence-dot" aria-hidden="true"/>}{item.label}<span className="visually-hidden">{item.present ? "已提供" : "未提供"}</span></li>)}</ul>
              <label className="consent-box"><input ref={consentInput} type="checkbox" checked={consent} aria-describedby="analysis-readiness" onChange={(event) => { if (!event.target.checked) clearResult(); setConsent(event.target.checked); setConsentNotice(""); }}/><span>我确认仅使用获授权、已脱敏的教学科研资料，同意将本次检查资料按模型分工发送至 {destination} 处理，并由医师复核结果。</span></label>
              <div className="input-action-row">
              <button className={`analyze-button${loading ? " cancel-analysis" : ""}`} aria-describedby="analysis-readiness" onClick={() => loading ? cancelAnalysis() : void analyze()} disabled={!loading && (busy || statusLoading)}>{loading ? <X size={18}/> : <ScanLine size={18}/>}<span>{loading ? "取消本次分析" : analyzeLabel}</span>{!loading && <ArrowRight size={17}/>}</button>
              <p id="analysis-readiness" className="action-readiness" role="status" aria-live="polite" aria-atomic="true">{canAnalyze ? <Check size={14} aria-hidden="true"/> : <Info size={14} aria-hidden="true"/>}<span>{actionReadiness}</span></p>
              </div>
              {(error || uploadError) && <p className="input-footnote input-error-summary" role="alert"><Info size={12}/><span>{error ? "提交未完成，请在“AI 分析”中查看原因。" : "部分图片未添加，请在影像区查看原因。"}</span></p>}
              </div>
              </div>
          </section>
          <section id="findings-panel" aria-label="AI 分析" className="studio-panel" hidden={tab !== "findings"} aria-busy={loading}>
            <div className="studio-panel-heading"><div><h2 ref={resultHeading} tabIndex={-1}>AI 分析</h2>{studyCaption && <p>{studyCaption}</p>}</div>
              {loading && <button onClick={cancelAnalysis}>取消分析</button>}
            </div>
            <div className="studio-panel-content">
                {pendingReview ? <div ref={studyReviewRegion} className="study-review-scroll" role="region" aria-label="检查资料核对" tabIndex={0}>
                  {error && <p className="study-request-error" role="alert">{error}</p>}
                  <RunProgress progress={progress} outcome={runOutcome} elapsedMs={elapsedMs} compact/>
                  <StudyReviewPanel review={pendingReview.review} selection={{ bodyPart: pendingReview.input.bodyPart, anatomy: pendingReview.input.anatomy || "不明", laterality: pendingReview.input.laterality || "不明" }} onConfirm={confirmStudy} onDismiss={dismissStudyReview} disabled={busy}/>
                </div> : error ? <div className="study-review-scroll" role="region" aria-label="提交失败详情" tabIndex={0}>{analysisErrorPanel}<RunProgress progress={progress} outcome={runOutcome} elapsedMs={elapsedMs} compact/></div> : loading || runOutcome === "cancelled" ? <div className="study-review-scroll" role="region" aria-label="实时处理进度" tabIndex={0}><RunProgress progress={progress} outcome={runOutcome} elapsedMs={elapsedMs}/></div> : !analysis ? <div className="studio-empty">
                  <h3>开始本次分析</h3><p>{inputNotice || "在病例资料中核对输入并提交后，这里会显示分析进度和结果。"}</p>
                  <button className="secondary-button" onClick={() => setTab("details")}>前往病例资料<ArrowRight size={14}/></button>
                </div> : <>
                  <div className="result-topline"><span className={`result-mode ${analysis.mode}`}><span/>{analysis.mode === "demo" ? "预设教学示例" : "实时模型输出"}</span><span>{analysis.mode === "demo" ? "未进行图像推理" : hasImages ? "待医师复核" : "仅整理文字 · 未读取影像"}</span></div>
                  <div className="result-exam-context"><strong>{examLabel}</strong><span>{hasImages ? `${images.length} 张影像` : "无影像输入"} · {projectionLabel(displayStudy.projection)}{resolvedStudy?.source === "model" ? " · 自动识别，待核实" : ""}</span></div>
                  <div className="result-body">
                    <RunProgress progress={progress} outcome={runOutcome} elapsedMs={elapsedMs} compact/>
                    <div className="summary-box"><span><FileText size={14}/>判读摘要</span><p>{analysis.report.summary}</p></div>
                    {reviewPriorities.length > 0 && <div className="review-box review-priorities"><h4><Focus size={16}/>需要优先核实的问题</h4><ul>{reviewPriorities.map((item, index) => <li key={index}>{item.topics.length > 0 && <strong className="review-priority-topic">{item.topics.join("；")}</strong>}<span>{item.text}</span></li>)}</ul></div>}
                    {analysis.collaboration && !analysis.collaboration.isDemo && analysis.collaboration.review.usesImage === false && <p className="review-input-note">复核仅核对文字，未再次读取影像。</p>}
                    <ReportSection title="影像质量与信息完整性"><ul className="plain-list">{analysis.report.quality.map((item, index) => <li key={index}>{item}</li>)}</ul></ReportSection>
                    <ReportSection title={hasImages ? "主要影像观察" : "人工观察整理"}><div className="findings-list">{analysis.report.findings.map((finding, index) => <div className="finding-item" key={index}>
                      <span className="region-tag">{finding.region}</span><p>{finding.observation}</p>
                      {finding.uncertainty && <p className="finding-uncertainty"><strong>待核实：</strong>{finding.uncertainty}</p>}
                      <details className="finding-evidence"><summary className="result-details-summary">查看判断依据<ChevronDown size={14}/></summary><dl><dt>依据</dt><dd>{finding.basis}</dd></dl></details>
                    </div>)}</div></ReportSection>
                    {analysis.report.differentials.length > 0 && <ReportSection title="鉴别思路"><div className="differentials">{analysis.report.differentials.map((item, index) => <details key={index}><summary className="result-details-summary"><span>{String(index + 1).padStart(2, "0")}</span><strong>{item.name}</strong><ChevronDown size={14}/></summary><dl><dt>支持依据</dt><dd>{item.support}</dd><dt>反对或缺失依据</dt><dd>{item.against}</dd><dt>下一步核实</dt><dd>{item.nextCheck}</dd></dl></details>)}</div></ReportSection>}
                    {analysis.report.questions.length > 0 && <div className="missing-information"><div className="missing-heading"><CircleHelp size={16}/><h4>待补充的信息</h4><span>由使用者核实</span></div><p>请查阅原始资料后补充。不确定时保留未知，不要让模型代答。</p><ul>{analysis.report.questions.map((item, index) => <li key={index}><span>{String(index + 1).padStart(2, "0")}</span>{item}</li>)}</ul><button className="secondary-button" onClick={supplementInputs}><ClipboardCheck size={14}/>返回补充临床资料<ArrowRight size={13}/></button><small>修改输入后需重新运行，原结果与复核状态将清除。</small></div>}
                    <details className="limitations-details"><summary><Info size={14}/>局限与参考资料<ChevronDown size={14}/></summary><ul className="plain-list">{analysis.report.limitations.map((item, index) => <li key={index}>{item}</li>)}</ul><p className="reference-context">以下资料用于背景核查，不能单独证明本例影像结论。</p><div className="references">{analysis.report.references.filter((reference) => /^https?:\/\//i.test(reference.url)).map((reference, index) => <a key={index} href={reference.url} target="_blank" rel="noreferrer"><BookOpen size={14}/><span>{reference.title}<small>{reference.note}</small></span><ArrowRight size={13}/></a>)}</div></details>
                    <details className="technical-details">
                      <summary className="result-details-summary"><Info size={15}/><span>技术详情</span><ChevronDown size={14}/></summary>
                      <div className="technical-details-content">
                        <dl className="technical-metadata"><dt>输出模型</dt><dd>{analysis.model}</dd><dt>生成时间</dt><dd>{displayTime(analysis.generatedAt)}</dd></dl>
                        {analysis.report.priorityReview.length > 0 && <section className="technical-review"><h4>最终核实清单</h4><ul className="plain-list">{analysis.report.priorityReview.map((item, index) => <li key={index}>{item}</li>)}</ul></section>}
                        <section className="technical-steps"><h4><CheckCheck size={15}/>{analysis.steps.length} 个处理步骤已完成</h4><div className="execution-steps">{analysis.steps.map((step) => <div key={step.id}><span><Check size={12}/></span><p><strong>{step.title}</strong><small>{step.detail}</small></p></div>)}</div></section>
                        {analysis.collaboration && <CollaborationPanel trace={analysis.collaboration} hasImages={hasImages}/>}
                      </div>
                    </details>
                    <button className="secondary-button next-button" onClick={() => setTab("draft")}><FileText size={15}/>查看并编辑报告草稿<ArrowRight size={14}/></button>
                  </div>
                  <div className="result-footer"><span>{displayTime(analysis.generatedAt)}</span></div></>}
            </div>
          </section>
          <section id="draft-panel" aria-label="报告草稿" className="studio-panel" hidden={tab !== "draft"}>
            <div className="studio-panel-heading"><div><h2>报告草稿</h2><p>{studyCaption || "当前检查"}{hasDraft ? (reviewed ? " · 已复核" : " · 待复核") : " · 人工记录"}</p></div>
              <button aria-label={draftEditing ? "完成编辑" : "编辑草稿"} title={draftEditing ? "完成编辑" : "编辑草稿"}
                disabled={busy || pdfExporting} onClick={() => {
                  setDraftEditing(!draftEditing);
                  if (!draftEditing) window.requestAnimationFrame(() => (hasDraft ? document.getElementById("draft-findings") : observationInput.current)?.focus());
                }}>{draftEditing ? <Check size={17}/> : <Pencil size={16}/>}</button>
            </div>
            <div className="studio-panel-content studio-draft-preview">
              {hasDraft ? <ReportDraftEditor value={draftSections} editing={draftEditing} onChange={next => { setDraftSections(next); setDraftModified(true); setReviewed(false); setPdfError(""); }}
                exporting={pdfExporting}/> : <section><h3><label htmlFor="studio-observation">影像所见</label></h3>
                {draftEditing ? <textarea id="studio-observation" ref={observationInput} rows={5} maxLength={4000} value={observations} placeholder="记录观察到的位置、范围和形态"
                  onChange={event => editInput(setObservations, event.target.value)}/> : <p>{observations || "点右上角铅笔记录人工所见。"}</p>}
              </section>}
              {reviewItems.length > 0 && <section className="studio-review-list"><h3>复核要点</h3>
                {reviewItems.map(text => <label key={text}><input type="checkbox" checked={checkedItems.includes(text)} onChange={() => {
                  setCheckedItems(current => current.includes(text) ? current.filter(item => item !== text) : [...current, text]);
                }}/><span>{text}</span></label>)}
              </section>}
              {hasDraft && <label className="review-checkbox"><input type="checkbox" checked={reviewed} disabled={pdfExporting || !draft.trim()} onChange={event => setReviewed(event.target.checked)}/>
                <span>我已对照原始资料复核本草稿。</span></label>}
              {pdfError && <p className="draft-export-error" role="alert">{pdfError}</p>}
            </div>
            <div className="studio-panel-footer">
              {hasDraft && <button disabled={pdfExporting || !draft.trim()} onClick={() => void exportReport()}>完整记录 TXT</button>}
              <button disabled={!hasDraft || !draft.trim() || pdfExporting} title={hasDraft ? "导出报告 PDF" : "加入回复或完成全片分析后可导出"} aria-label="导出报告 PDF"
                onClick={() => void exportPdf()}>{pdfExporting ? <LoaderCircle size={15} className="spin"/> : <Download size={15}/>}
                {pdfExporting ? "正在生成…" : "导出草稿"}</button>
            </div>
          </section>
        </aside>
      </main>
      {helpOpen && <div className="modal-backdrop" onClick={(event) => { if (event.target === event.currentTarget) setHelpOpen(false); }}>
        <section ref={helpModal} className="help-modal" role="dialog" aria-modal="true" aria-labelledby="help-title">
          <button className="modal-close icon-button" aria-label="关闭使用指南" onClick={() => setHelpOpen(false)}><X size={20}/></button>
          <div className="help-heading"><span className="modal-icon"><BookOpen size={25}/></span><h2 id="help-title">使用说明</h2></div>
          <ol className="help-steps" data-help-motion>
            <li><strong>开始一个病例</strong><p>上传 X 光片或选择教学示例。“本例补片”可为同一次检查添加影像，最多 4 张。换到下一例时点“新建病例”。每张缩略图旁都可以删除影像。</p></li>
            <li><strong>分析与练习</strong><p>导入影像后，可在输入框补充病史或修改教学示例的模拟病史。点击发送或按 Enter 开始全片分析，病史可留空。分析完成后可继续追问。“局部分析”支持圈选原片后提问，“教学引导”提供体位判断和观察顺序等练习。</p></li>
            <li><strong>核对与导出</strong><p>点击“加入报告草稿”保留选中的回答。在右上角“报告”中编辑、复核并导出 PDF 或 TXT。</p></li>
          </ol>
          <details className="help-details">
            <summary>文件要求与其他说明</summary>
            <p>普通图片支持 PNG、JPEG、WebP，每张不超过 8 MiB。DICOM 原文件不超过 64 MiB，仅支持单帧 CR/DX 原生未压缩灰度片，其中 DX 限 For Presentation 类型。处理后的图片合计不超过 8 MiB。</p>
            <p>工作台仅支持普通 X 光，不支持 CT、MRI、乳腺摄影、牙科专用影像或透视。类别不支持、不可读或部位冲突的影像需更换或补正；资料待确认时，您需对照原图核实后继续。</p>
            <p>如需整理文字，可在“病例资料”中选择检查部位、填写人工观察并确认授权，再点击“整理医师所见”。资料更改后，旧结果与追问会清除，您需重新授权并分析。草稿修改后需再次复核，导出文件保留当前复核状态。</p>
            <p>图片在提交前仅由{host === "web" ? "浏览器" : "本机"}处理，原 DICOM 和文件元数据不会提交；画面内的个人信息需您自行遮除。各模型接收的内容见右上角“AI 分析流程”。</p>
          </details>
          <div className="help-privacy" data-help-motion><LockKeyhole size={17}/><p>您需先遮除姓名等个人信息。提交后，资料会发送至 {destination}；{host === "web" ? "本站" : "桌面版"}不持久保存病例，模型服务按各自政策处理。</p></div>
          <p className="help-limit" data-help-motion>当前版本仅供教学科研，未经临床验证，不能用于真实患者的诊断、分诊或治疗决策。</p>
          <button className="analyze-button" onClick={() => setHelpOpen(false)}>返回工作台<ArrowRight size={16}/></button>
        </section>
      </div>}
    </div>
  );
}

function modelCallLabel(role: "vision" | "review", progress: AnalysisProgress[], outcome: RunOutcome, pipeline: "single" | "dual") {
  const calls = progress.filter((item) => item.model && (pipeline === "single" ? role === "vision" : role === "vision" ? item.stage === "study-review" || item.stage === "vision" : ["checklist", "reference", "review"].includes(item.stage)));
  if (!calls.length) return outcome === "idle" ? "尚未开始" : outcome === "running" ? "尚未进入此阶段" : "未收到此阶段的调用记录";
  return calls.map((item) => `${item.stage === "study-review" ? "材料核对" : item.stage === "vision" ? "初读" : item.stage === "checklist" ? "清单核对" : item.stage === "reference" ? "参考资料" : "复核"} · ${item.model} · ${item.status === "done" ? "已完成调用" : outcome === "running" ? "正在调用" : "调用已开始，未收到完成记录"}`).join("；");
}
function RunProgress({ progress, outcome, elapsedMs, compact = false }: { progress: AnalysisProgress[]; outcome: RunOutcome; elapsedMs: number; compact?: boolean }) {
  if (outcome === "idle") return null;
  const contents = <>
    <p className="run-evidence-note">阶段由服务端实时返回；配置完成不代表模型已经调用。</p>
    {progress.length ? <ol className="run-stages">{progress.map((item) => <li key={item.stage} data-stage={item.stage} data-status={item.status}>
      <span className="run-stage-icon" key={item.status} aria-hidden="true">{item.status === "done" ? <Check size={15}/> : outcome === "running" ? <LoaderCircle size={15} className="spin"/> : <Info size={15}/>}</span>
      <div><strong>{item.label}</strong><small>{item.status === "done" ? "已完成" : outcome === "running" ? "进行中" : "未收到完成记录"} · 服务端 {durationLabel(item.elapsedMs)}</small><p>{item.detail}</p>{item.model && <p className="run-model">调用模型：{item.model}</p>}</div>
    </li>)}</ol> : <p className="run-no-events">{outcome === "running" ? "请求已发出，等待服务端返回首个处理阶段。" : "未收到阶段事件，无法据此确认各模型的调用情况。"}</p>}
    {outcome === "running" && <p className="run-wait-note">{elapsedMs >= 30_000 ? "等待时间较长：影像核对、初读与复核可能需要连续多次模型请求。当前没有收到新的阶段信息时，不代表已完成或失败。可以取消本次分析。" : "正在等待真实处理结果，可随时取消。"}</p>}
    {outcome === "cancelled" && <p>本次分析已取消，未生成报告。上方仅保留取消前收到的记录。</p>}
  </>;
  return compact ? <details className="run-record"><summary><span>{RUN_LABELS[outcome]} · 已耗时 {durationLabel(elapsedMs)}<small className="run-call-summary">{progress.some((item) => item.model) ? `已收到 ${new Set(progress.flatMap((item) => item.model ? [item.model] : [])).size} 个模型的调用事件` : "尚无模型调用记录"}</small></span><ChevronDown size={14}/></summary>{contents}</details> : <section className="run-progress" aria-label="本次分析进度"><div className="run-progress-heading"><h3>{RUN_LABELS[outcome]}</h3><span aria-live="off">已耗时 {durationLabel(elapsedMs)}</span></div><p className="visually-hidden" role="status">{progress.at(-1)?.label || RUN_LABELS[outcome]}</p>{contents}</section>;
}

function ReportSection({ title, children }: { title: string; children: React.ReactNode }) {
  return <section className="report-section"><h4>{title}</h4>{children}</section>;
}

function ModelWorkflow({ models, pipeline, loading, failed, reason, hasImages, progress, outcome }: { progress: AnalysisProgress[]; outcome: RunOutcome; hasImages: boolean; models: ModelStatus[]; pipeline: "single" | "dual"; loading: boolean; failed: boolean; reason?: string }) {
  const vision = models.find((model) => model.role === "vision");
  const review = models.find((model) => model.role === "review");
  const configurationKnown = !loading && !failed;
  const visionInputKnown = configurationKnown && vision?.configured;
  const reviewInputKnown = configurationKnown && review?.configured;
  const cards = [
    { role: "vision" as const, icon: ScanLine, model: vision, enabled: true,
      title: !visionInputKnown ? "模型分析" : pipeline === "single" ? vision.imageInput ? "影像分析与报告" : "文字分析与报告" : vision.imageInput ? "AI 初步分析" : "首轮文字整理",
      detail: !visionInputKnown ? "模型分工与支持的输入需在配置确认后显示。" : vision.imageInput ? "根据本次影像及临床资料生成初步影像描述，并提示图像质量限制和不确定内容。" : "整理人工观察与临床文字，不读取影像。",
      inputKind: !visionInputKnown ? "待配置确认" : vision.imageInput ? "影像与临床文字" : "仅人工观察与临床文字" },
    { role: "review" as const, icon: Layers3, model: review, enabled: !configurationKnown || pipeline === "dual",
      title: !reviewInputKnown ? "AI 二次核查" : review.imageInput ? "AI 二次核查" : "AI 二次核查（仅文字）",
      detail: !reviewInputKnown ? "模型分工与支持的输入需在配置确认后显示。" : review.imageInput ? "根据同一组影像、初步分析及临床资料，核查分析结果，列出一致结论、差异和待确认事项。此步骤不代表医师复核。" : "仅复核首轮候选观察与临床文字，不读取原始影像。",
      inputKind: !reviewInputKnown ? "待配置确认" : review.imageInput ? "同一组影像、首轮候选观察与临床文字" : "仅首轮候选观察与临床文字" },
  ];
  const materialNotice = outcome !== "idle"
    ? hasImages ? "本次材料：影像与文字。实际调用见卡片记录，影像读取情况以返回的分析记录为准。" : "本次材料：仅文字，未提供影像；本次不读取影像像素。实际调用见卡片记录。"
    : hasImages
      ? !visionInputKnown ? "当前材料：已上传影像，尚未提交，图片仍在本地；模型输入能力待配置确认。"
        : vision.imageInput ? "当前材料：已上传影像，尚未提交，图片仍在本地；确认提交后，支持影像的模型将按上述分工读取图片。"
          : "当前材料：已上传影像，尚未提交，图片仍在本地；当前分析模型仅支持文字，无法进行图像分析。"
      : !visionInputKnown ? "当前材料：尚未上传影像；上传后仍需确认模型输入能力并提交；仅提交文字时，不读取影像。"
        : vision.imageInput ? "当前材料：尚未上传影像；上传并确认提交后，支持影像的模型将按上述分工读取图片；仅提交文字时，各模型只处理文字。"
          : "当前材料：尚未上传影像；当前分析模型仅支持文字，上传后也不能进行图像分析；仅提交文字时，整理人工观察与临床资料。";
  return <details className="model-workflow" data-entry="workflow">
    <summary className="model-workflow-summary">
      <span>AI 分析流程</span>
      <span className="workflow-summary-text">{configurationKnown ? `${cards[0].title}${pipeline === "dual" ? ` → ${cards[1].title}` : ""} → 医师确认` : "模型分工待配置确认"}</span>
      <span className="workflow-mode">{loading ? "读取配置中" : failed ? "配置状态未知" : pipeline === "dual" ? "两阶段分析" : "单模型模式"}</span>
      <ChevronDown size={15}/>
    </summary>
    <div className="workflow-popover" tabIndex={0} role="region" aria-label="模型分工详情"><div className="model-workflow-grid">
      {cards.map(({ role, icon: Icon, title, model, enabled, detail, inputKind }) => <div key={role} className={`model-role-card ${!enabled ? "inactive" : ""}`}>
        <div className="model-role-title">
          <span className="model-role-icon"><Icon size={17}/></span><h3>{title}</h3>
          <span className={`model-config-pill ${!loading && !failed && enabled && model?.configured ? "ready" : ""}`}>{loading ? "读取中" : failed ? "状态未知" : !enabled ? "未启用" : model?.configured ? "已配置" : "待配置"}</span>
        </div>
        <p>{!enabled ? "本次不调用复核模型" : detail}</p>
        <div className="model-role-meta">{loading ? "正在读取配置" : failed ? "无法确认当前模型" : !enabled ? "需配置复核模型后启用" : <><span>{model?.provider || "服务待配置"}</span><span>{model?.model === "deepseek-flash" ? "DeepSeek-v4.1 flash-1017" : model?.model || "模型待配置"}</span></>}</div>
        {enabled && <span className="model-input-kind">支持输入：{inputKind}</span>}
        {enabled && <p className="model-call-status">本次分析：{modelCallLabel(role, progress, outcome, pipeline)}</p>}
      </div>)}
      <div className="model-role-card human-role"><div className="model-role-title"><span className="model-role-icon"><ClipboardCheck size={17}/></span><h3>医师复核</h3></div><p>对照原始影像及临床资料核对结果，处理差异并修改报告草稿。</p><div className="model-role-meta"><ShieldCheck size={11}/>最终判断由医师完成</div></div>
    </div>
    <div className="workflow-caption"><Info size={12}/><span>{materialNotice}</span></div>
    <div className="workflow-caption"><Info size={12}/><span>{loading ? "配置状态正在读取，尚未调用模型。" : failed ? "配置检查失败，请刷新后再提交。" : "“已配置”表示参数已填写；连接与输出质量仍需实际调用确认。"}</span></div>
    {!loading && !failed && reason && <p className="configuration-reason">{reason}</p>}
    </div>
  </details>;
}

function CollaborationPanel({ trace, hasImages }: { hasImages: boolean; trace: NonNullable<Analysis["collaboration"]> }) {
  return <div className="collaboration-panel"><div className="collaboration-notice"><Info size={15}/><p>{trace.isDemo ? "以下初读与复核记录均为预设文本，未调用模型或分析影像。" : "保留两阶段输出供逐项核查。模型之间意见一致并不等于事实已证实，分歧也不能通过简单投票解决。"}</p></div><div className="collaboration-stage"><div className="collaboration-stage-heading"><span>01</span><div><h3>初读记录</h3><p>{trace.initial.model}</p></div><span className="input-kind-tag">{trace.isDemo ? "预设文本" : imageInputLabel(hasImages, trace.initial.usesImage)}</span></div><p className="initial-summary">{trace.initial.summary}</p><details className="collaboration-details"><summary>查看初读观察与质量限制<ChevronDown size={13}/></summary><ul className="plain-list">{trace.initial.quality.map((item, index) => <li key={index}>{item}</li>)}</ul><div className="findings-list">{trace.initial.findings.map((item, index) => <div className="finding-item" key={index}><span className="region-tag">{item.region}</span><p>{item.observation}</p><dl><dt>依据</dt><dd>{item.basis}</dd><dt>待核实</dt><dd>{item.uncertainty}</dd></dl></div>)}</div><div className="initial-limitations"><strong>初读局限</strong><ul className="plain-list">{trace.initial.limitations.map((item, index) => <li key={index}>{item}</li>)}</ul></div></details></div><div className="collaboration-stage"><div className="collaboration-stage-heading"><span>02</span><div><h3>复核记录</h3><p>{trace.review.model}</p></div><span className="input-kind-tag">{trace.isDemo ? "预设文本" : imageInputLabel(hasImages, trace.review.usesImage)}</span></div>{!trace.isDemo && (!hasImages || trace.review.usesImage === false) && <p className="text-review-note">复核模型未读取影像，只核对初读文字与临床资料，不能视为第二次独立读片。</p>}<div className="agreement-block"><h4><CheckCheck size={15}/>一致意见<span>仍需核实</span></h4>{trace.review.agreements.length ? <ul className="plain-list">{trace.review.agreements.map((item, index) => <li key={index}>{item}</li>)}</ul> : <p className="trace-empty">本次未列出明确一致意见。</p>}</div><div className="disagreement-block"><h4><Focus size={15}/>需处理的分歧<span>{trace.review.disagreements.length} 项</span></h4>{trace.review.disagreements.length ? <div className="disagreement-list">{trace.review.disagreements.map((item, index) => <article key={index} className="disagreement-item"><h5>{item.topic}</h5><dl><dt>初读</dt><dd>{item.initial}</dd><dt>复核</dt><dd>{item.review}</dd></dl><p><ClipboardCheck size={13}/><span><strong>人工核实</strong>{item.action}</span></p></article>)}</div> : <p className="trace-empty">未列出分歧，不代表两阶段结论已被证实。</p>}</div><div className="unresolved-block"><h4><CircleHelp size={15}/>仍无法确定</h4>{trace.review.unresolved.length ? <ul className="plain-list">{trace.review.unresolved.map((item, index) => <li key={index}>{item}</li>)}</ul> : <p className="trace-empty">本次未单列待确认事项，仍需核对影像质量与缺失信息。</p>}</div></div><div className="trace-boundary"><ShieldCheck size={15}/><p>查看“AI 分析结果”中的信息缺口和参考资料，再对照原始资料完成报告复核。外部参考资料不构成本例诊断证据。</p></div></div>;
}
