"use client";
import { useEffect, useRef, useState, type ComponentType, type ReactNode } from "react";
import { LengthHint, ReadingChat, type ReadingMessage } from "@/components/reading-chat";
import { normalizeRegion, type ImageRegion } from "@/lib/region-selection";
import { DraftComparisonPanel } from "./draft-comparison";
import { DraftAttachments, PhysicianEditor } from "./physician-drafts";
import { editNote, reviseFilms, sameDrafts, snapshotDrafts, DRAFT_LIMIT, STUDY, type DraftState, type Note } from "./physician-draft-state";
import { useReportVersions, ReportPanel } from "./report-panel";
import "./interaction.css";
import { downloadReportFile, type SaveReportFile } from "@/lib/report-file";
import type { ExampleCase } from "@/lib/example-cases";
import { loadPreparedImage, serializeStudyRequest } from "@/lib/public-example-transport";
import { AnalysisRequestError, analysisFailure, analysisHttpError, checkAnalysisBody } from "@/lib/analysis-request";
import StudyReviewPanel from "@/components/study-review-panel";
import type { AnalyzeInput, DraftComparison, AnalysisProgress, ChatInput, ChatResult, ResolvedStudy, StudyReview, StudySelection } from "@/lib/contracts";
import RadiographUploader, { type RadiographChange, type UploadedRadiograph } from "@/components/radiograph-uploader";
import { BODY_PARTS, LATERALITY_OPTIONS, MAX_RADIOGRAPH_IMAGES, RADIOGRAPHY_PROFILES, type BodyPart } from "@/lib/radiography";
import {
  ArrowRight, BookOpen, Check, CheckCheck,
  ChevronDown, CircleHelp, ClipboardCheck,
  FileText, Focus, Info, Layers3, LoaderCircle, PanelRight,
  LockKeyhole, ChevronLeft, RotateCcw, ScanLine, ShieldCheck,
  X,
} from "lucide-react";

type WorkbenchProps = {
  request: (path: string, init?: RequestInit) => Promise<Response>;
  host: "web" | "desktop";
  BrandLink: ComponentType<{ children: ReactNode }>;
  saveFile?: SaveReportFile;
  analysisBodyLimit?: number;
};

type Mode = "demo" | "live";
type InspectorTab = "conversation" | "details" | "findings" | "draft" | "physician";
type ModelStatus = { role: "vision" | "review"; label: string; provider: string; model: string; configured: boolean; imageInput: boolean };
type Status = { configured: boolean; model: string; provider: string; reason?: string; pipeline?: "single" | "dual"; models?: ModelStatus[]; dataRecipients?: string[] };
export type Analysis = {
  mode: Mode; model: string; generatedAt: string;
  outputStyle?: "concise";
  study?: ResolvedStudy;
  steps: { id: string; title: string; status: "done"; detail: string }[];
  report: {
    summary: string; quality: string[];
    findings: { region: string; observation: string; basis: string; uncertainty: string }[];
    differentials: { name: string; support: string; against: string; nextCheck: string }[];
    priorityReview: string[]; questions: string[]; limitations: string[]; draft: string; draftComparison?: DraftComparison[];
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
export default function WorkbenchClient({ request, BrandLink, host, saveFile = downloadReportFile, analysisBodyLimit }: WorkbenchProps) {
  const [clinicalContext, setClinicalContext] = useState("");
  const [textOnly, setTextOnly] = useState("");
  const [physician, setPhysician] = useState<DraftState>({notes:{}});
  const [activeImage, setActiveImage] = useState<string | null>(null);
  const [selectImageRequest, setSelectImageRequest] = useState<{ id: string }>();
  const [editingStudy, setEditingStudy] = useState(false);
  const [undoRevision, setUndoRevision] = useState(0);
  const [omitHistory, setOmitHistory] = useState(false);
  const [analysisInput, setAnalysisInput] = useState<AnalyzeInput>();
  const [projection, setProjection] = useState("体位不明");
  const [bodyPart, setBodyPart] = useState<BodyPart>("部位不明");
  const [anatomy, setAnatomy] = useState("");
  const [laterality, setLaterality] = useState<(typeof LATERALITY_OPTIONS)[number]>("不明");
  const [question, setQuestion] = useState("");
  const [images, setImages] = useState<UploadedRadiograph[]>([]);
  const [caseRevision, setCaseRevision] = useState(0);
  const [connectionAttempt, setConnectionAttempt] = useState(0);
  const [status, setStatus] = useState<Status>(EMPTY_STATUS);
  const [statusLoading, setStatusLoading] = useState(true);
  const [statusError, setStatusError] = useState("");
  const [supplementaryOpen, setSupplementaryOpen] = useState(true);
  const [analysis, setAnalysis] = useState<Analysis | null>(null);
  const [studyConfirmed, setStudyConfirmed] = useState(false);
  const [pendingReview, setPendingReview] = useState<{ review: StudyReview; input: AnalyzeInput; version: number; message?: ReadingMessage } | null>(null);
  const reports = useReportVersions({ host, saveFile, images });
  const [analysisStale, setAnalysisStale] = useState(false);
  const [showPrevious, setShowPrevious] = useState(false);
  const [completedRun, setCompletedRun] = useState<{progress: AnalysisProgress[]; duration: number}>();
  const [exampleError, setExampleError] = useState<{example: ExampleCase; message: string}>();
  const [mobileImage, setMobileImage] = useState(true);
  const [dispatchNotice, setDispatchNotice] = useState("");
  const [taskResult, setTaskResult] = useState("");
  const [loading, setLoading] = useState(false);
  const [progress, setProgress] = useState<AnalysisProgress[]>([]);
  const [runOutcome, setRunOutcome] = useState<RunOutcome>("idle");
  const [elapsedMs, setElapsedMs] = useState(0);
  const runStartedAt = useRef(0);
  const [processing, setProcessing] = useState(false);
  const [exampleLoading, setExampleLoading] = useState(false);
  const [error, setError] = useState("");
  const [failedRequestId, setFailedRequestId] = useState("");
  const [retryAnalysis, setRetryAnalysis] = useState<{ input: AnalyzeInput; version: number } | null>(null);
  const [uploadError, setUploadError] = useState("");
  const [inputNotice, setInputNotice] = useState("");
  const [tab, setTab] = useState<InspectorTab>("conversation");
  const [inspectorOpen, setInspectorOpen] = useState(true);
  const [region, setRegion] = useState<ImageRegion | null>(null);
  const [locateRegion, setLocateRegion] = useState<{ region: ImageRegion; revision: number } | null>(null);
  const [selectRegionRequest, setSelectRegionRequest] = useState(0);
  const [uploadHint, setUploadHint] = useState<"局部分析" | "上传影像" | null>(null);
  const [chatStudy, setChatStudy] = useState<ResolvedStudy>();
  const [messages, setMessages] = useState<ReadingMessage[]>([]);
  const [chatInput, setChatInput] = useState("");
  const [chatLoading, setChatLoading] = useState(false);
  const [chatError, setChatError] = useState("");
  const [chatRequest, setChatRequest] = useState<{ input: AnalyzeInput; message: ReadingMessage } | null>(null);
  const [helpOpen, setHelpOpen] = useState(false);
  const workbenchRoot = useRef<HTMLDivElement>(null);
  const exampleTrigger = useRef<HTMLButtonElement>(null);
  const requestVersion = useRef(0);
  const activeController = useRef<AbortController | null>(null);
  const supplementaryDetails = useRef<HTMLDetailsElement>(null);
  const configurationButton = useRef<HTMLButtonElement>(null);
  const studyReviewRegion = useRef<HTMLDivElement>(null);
  const helpModal = useRef<HTMLElement>(null);
  const resultHeading = useRef<HTMLHeadingElement>(null);
  const locating = useRef<ImageRegion | null>(null);
  const [shortScreen, setShortScreen] = useState(false);
  const busy = loading || chatLoading || processing || exampleLoading;
  const models: ModelStatus[] = status.models ?? [{ role: "vision", label: "影像辅助模型", provider: status.provider, model: status.model, configured: status.configured, imageInput: true }];
  const recipients = status.dataRecipients?.length ? status.dataRecipients.join("、") : [...new Set(models.filter((model) => model.configured).map((model) => model.provider))].join("、");
  const destination = (host === "desktop" ? "团队模型网关，再转交" : "") + (recipients || "配置后显示的模型服务");
  const profile = RADIOGRAPHY_PROFILES[bodyPart];
  const lateralities = LATERALITY_OPTIONS.filter((item) => profile.laterality ? item !== "不适用" : item === "不适用" || item === "不明");
  const hasImages = images.length > 0;
  const { notes } = physician;
  const observations = hasImages ? notes[STUDY]?.text ?? "" : textOnly;
  const currentId = images.find(image => image.id === activeImage)?.id ?? images[0]?.id;
  const noteTarget = editingStudy ? STUDY : currentId;
  const draftImageIds = images.filter(image => notes[image.id]?.text.trim()).map(image => image.id);
  const includedNotes = snapshotDrafts(notes, images);
  const materialChanged = Boolean(analysisInput && !analysisStale && hasImages &&
    (!sameDrafts(includedNotes, analysisInput.physicianDrafts) || analysisInput.clinicalContext !== (omitHistory ? "" : clinicalContext)));
  const composingHistory = !analysis && !region;
  const historySent = messages.some(message => message.caseSubmission);
  const resolvedStudy = chatStudy ?? analysis?.study;
  const hasDraft = reports.hasDraft;
  const draft = reports.draft;
  const textLimit = clinicalContext.length > 3000 ? {target:"clinical-context", message:"病史超过 3,000 字，请精简后发送。"}
    : !hasImages && observations.length > 4000 ? {target:"observations", message:"初步所见超过 4,000 字，请精简后发送。"}
    : question.length > 1000 ? {target:"case-question", message:"重点问题超过 1,000 字，请精简后发送。"} : null;
  const caseHasWork = Boolean(hasImages || clinicalContext || observations || question || bodyPart !== "部位不明" ||
    anatomy || laterality !== "不明" || projection !== "体位不明" || reports.hasHistory || messages.length || chatInput || busy);
  const imageIndex = images.findIndex(item => item.id === region?.imageId) + 1;
  const displayStudy = resolvedStudy ?? { bodyPart, anatomy: anatomy || "不明", laterality, projection };
  const resultStudy = analysis?.study ?? resolvedStudy ?? { bodyPart, anatomy, laterality, projection, source: "user" };
  const examLabel = [resultStudy.bodyPart, resultStudy.anatomy === resultStudy.bodyPart ? "" : resultStudy.anatomy, `侧别：${resultStudy.laterality}`].filter(Boolean).join(" · ");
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
    if (!loading && !chatLoading) return;
    const timer = window.setInterval(() => setElapsedMs(performance.now() - runStartedAt.current), 1000);
    return () => window.clearInterval(timer);
  }, [loading, chatLoading]);

  // Stage both parts of a teaching case before replacing the user's current case.
  async function loadExample(example: ExampleCase) {
    if (busy || activeController.current) return;
    setMobileImage(true); setExampleLoading(true); setExampleError(undefined);
    const version = requestVersion.current;
    const controller = new AbortController();
    activeController.current = controller;
    let timedOut = false;
    const timeout = window.setTimeout(() => { timedOut = true; controller.abort(); }, 30_000);
    try {
      const prepared = example.image && await loadPreparedImage(example.image.preparedId, controller.signal);
      if (requestVersion.current !== version) return;
      controller.signal.throwIfAborted();
      const group = BODY_PARTS.includes(example.bodyPart as BodyPart) ? example.bodyPart as BodyPart : "部位不明";
      const exampleProfile = RADIOGRAPHY_PROFILES[group];
      const view = exampleProfile.projections.includes(example.projection) ? example.projection : "体位不明";
      resetCase();
      setBodyPart(group);
      setAnatomy(exampleProfile.anatomies.includes(example.anatomy) ? example.anatomy : exampleProfile.allowCustomAnatomy ? example.anatomy.slice(0, 40) : "");
      setLaterality(LATERALITY_OPTIONS.includes(example.laterality as typeof laterality) && (exampleProfile.laterality ? example.laterality !== "不适用" : ["不明", "不适用"].includes(example.laterality)) ? example.laterality as typeof laterality : "不明");
      setProjection(view);
      setClinicalContext(example.clinicalContext); setTextOnly(example.observations);
      if (prepared && example.image) setImages([{ ...prepared, id: "image-1", projection: view, name: example.image.filename, sourceFormat: "raster" }]);
    } catch {
      if (requestVersion.current !== version || controller.signal.aborted && !timedOut) return;
      setExampleError({example, message: example.title + (timedOut ? "加载超时。" : "加载失败。") + (caseHasWork ? "已保留当前病例。" : "可重试或导入本地影像。")});
    } finally {
      window.clearTimeout(timeout);
      if (requestVersion.current === version) { setExampleLoading(false); activeController.current = null; }
    }
  }

  function fetchStatus() {
    setStatusLoading(true); setStatusError("");
    setConnectionAttempt(n => n + 1);
  }
  useEffect(() => {
    const controller = new AbortController();
    const timeout = window.setTimeout(() => {
      controller.abort();
      setStatusError("连接阅片服务超时。"); setStatusLoading(false);
    }, 15_000);
    async function connect() {
      try {
        const response = await request("/api/status", { cache: "no-store", signal: controller.signal });
        const data = await response.json() as Status & { error?: string };
        if (controller.signal.aborted) return;
        if (!response.ok || typeof data.configured !== "boolean") {
          setStatusError(host === "desktop" && data.error?.includes("版本不匹配") ? "服务配置与此版本不匹配，请更新桌面版。" : "暂时连不上阅片服务。");
        } else setStatus(data);
      } catch {
        if (!controller.signal.aborted) setStatusError("暂时连不上阅片服务。");
      } finally {
        window.clearTimeout(timeout);
        if (!controller.signal.aborted) setStatusLoading(false);
      }
    }
    void connect();
    return () => { window.clearTimeout(timeout); controller.abort(); };
  }, [request, host, connectionAttempt]);
  useEffect(() => () => { activeController.current?.abort(); }, []);
  useEffect(() => {
    const screen = window.matchMedia("(max-width: 760px) and (max-height: 740px)");
    const update = () => {
      setShortScreen(screen.matches);
      if (!screen.matches) return;
      setInspectorOpen(true);
      // A soft keyboard can shorten a phone viewport while someone is typing.
      if (document.activeElement?.closest("#studio-inspector")) setMobileImage(false);
    };
    update();
    screen.addEventListener("change", update);
    return () => screen.removeEventListener("change", update);
  }, []);
  const leaveWarning = Boolean(reports.unsaved || textOnly.trim() || draftImageIds.length || notes[STUDY]?.text.trim() || chatInput.trim() || (!reports.hasDraft && (observations.trim() || question.trim() || clinicalContext.trim())) || loading || chatLoading);
  useEffect(() => {
    if (!leaveWarning) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = true; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [leaveWarning]);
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

  function openPanel(next: InspectorTab) {
    setInspectorOpen(true); setTab(next); setMobileImage(false);
    if (next === "conversation") setTaskResult("");
  }
  useEffect(() => {
    if (!physician.undo) return;
    const timer = window.setTimeout(() => setPhysician(state => ({notes: state.notes})), 10000);
    return () => window.clearTimeout(timer);
  }, [physician.undo]);
  function commitSubmission() {
    setUndoRevision(n => n + 1);
    setPhysician(state => state.undo ? {notes: state.notes} : state);
  }
  function changeNote(id: string, patch: Partial<Note>) {
    setPhysician(state => editNote(state, id, patch));
  }
  function openNote(id = currentId) {
    if (!hasImages) { revealSupplementary("observations"); return; }
    setEditingStudy(id === STUDY);
    if (id !== STUDY && id !== currentId) setSelectImageRequest({id});
    openPanel("physician");
  }
  function convertText() {
    changeNote(STUDY, {text: [observations, textOnly].filter(Boolean).join("\n\n"), excluded: false});
    setTextOnly("");
  }
  function checkDraftLength(input: AnalyzeInput) {
    const oversized = input.physicianDrafts?.find(item => item.text.length > DRAFT_LIMIT);
    if (!oversized) return true;
    openNote(oversized.imageId ?? STUDY);
    return false;
  }
  function submissionDetails(input: AnalyzeInput) {
    return {
      physicianDrafts: input.physicianDrafts,
      historyOmitted: Boolean(clinicalContext.trim() && !input.clinicalContext),
      attached: input.physicianDrafts?.map(item=>({
        label: item.imageId ? "图 " + (images.findIndex(image=>image.id===item.imageId)+1) + " 草稿" : "综合稿",
        text: item.text,
      })),
    };
  }
  function handleRegionChange(next: ImageRegion | null) {
    setRegion(next);
    if (next && !pendingReview && locating.current !== next) openPanel("conversation");
    locating.current = null;
  }

  function clearResult() {
    setFailedRequestId("");
    setRetryAnalysis(null);
    setChatRequest(null);
    requestVersion.current += 1;
    activeController.current?.abort();
    activeController.current = null;
    setPendingReview(null); setStudyConfirmed(false);
    setProgress([]); setRunOutcome("idle"); setElapsedMs(0);
    setExampleLoading(false);
    setAnalysis(null); setAnalysisInput(undefined); setAnalysisStale(false); setShowPrevious(false); setCompletedRun(undefined);
    setTaskResult(""); setError(""); setUploadError(""); setExampleError(undefined);
    setMessages([]); setChatInput(""); setChatError(""); setLoading(false); setChatLoading(false);
    setRegion(null); setLocateRegion(null); setUploadHint(null);
    setChatStudy(undefined);
  }
  function invalidateInput() {
    if (hasDraft || analysis) setInputNotice("资料已修改，旧稿已保留并标记为过期。请重新分析。");
    else if (messages.length || pendingReview || loading || chatLoading) setInputNotice("检查资料已更新，可重新提交。");
    reports.invalidate();
    clearResult();
  }
  function editInput(setter: (value: string) => void, value: string) { invalidateInput(); setter(value); }
  function editClinicalContext(value: string) {
    if (value === clinicalContext && !historySent) return;
    if (pendingReview || runOutcome !== "idle" || messages.length || hasDraft || chatLoading || chatError) {
      invalidateInput();
    }
    setExampleError(undefined); setClinicalContext(value);
  }
  function resetCase() {
    clearResult();
    reports.reset(); setDispatchNotice(""); locating.current = null;
    setCaseRevision(previous => previous + 1);
    setImages([]); setClinicalContext(""); setTextOnly(""); setQuestion("");
    setActiveImage(null); setSelectImageRequest(undefined); setEditingStudy(false);
    setPhysician({notes:{}}); setOmitHistory(false);
    setBodyPart("部位不明"); setAnatomy(""); setProjection("体位不明"); setLaterality("不明");
    setInputNotice(""); setProcessing(false);
    setSelectRegionRequest(0); setMobileImage(true);
    setTab("conversation"); setInspectorOpen(true); setSupplementaryOpen(true);
  }
  function pauseDrafts() {
    setPhysician(state => reviseFilms(state, images, images, undefined, true));
    setUndoRevision(n=>n+1);
  }
  function changeBodyPart(next: BodyPart) {
    pauseDrafts();
    invalidateInput();
    setBodyPart(next);
    // An unselected joint/spinal segment remains unknown; never choose the
    // first option on the user's behalf. A same-named region is unambiguous.
    setAnatomy(RADIOGRAPHY_PROFILES[next].anatomies.includes(next) ? next : "");
    setLaterality("不明"); setProjection("体位不明");
    setImages((current) => current.map((image) => ({ ...image, projection: "体位不明" })));
  }
  function changeImages(next: UploadedRadiograph[], change?: RadiographChange) {
    if (images.length && !next.length) { resetCase(); return; }
    invalidateInput();
    setPhysician(state => reviseFilms(state, images, next, change));
    if (!images.length && next.length) setSupplementaryOpen(true);
    setMobileImage(true);
    const replaced = next.length !== images.length || next.some((image,i) => image.data !== images[i].data);
    if (replaced) setDispatchNotice(dispatchNotice ? "影像已变更，当前版本尚未提交。此前提交的记录属于旧版。" : "");
    if (next.length === 1 && images.length) setProjection(next[0].projection);
    if (next.length > 1 && (projection === "多体位" || next.some(image => image.projection !== "体位不明"))) {
      setProjection(next.every(image => image.projection === next[0].projection) ? next[0].projection
        : next.some(image => image.projection === "体位不明") ? "体位不明" : "多体位");
    }
    setImages(next);
  }
  function focusInput(target: HTMLElement | null) {
    if (!target) return;
    target.focus({ preventScroll: true });
    target.scrollIntoView({ behavior: scrollBehavior(), block: "center" });
  }
  function revealSupplementary(id: string) {
    openPanel("details");
    setSupplementaryOpen(true);
    // Open before measuring or focusing: controls inside closed details cannot receive focus.
    if (supplementaryDetails.current) supplementaryDetails.current.open = true;
    window.requestAnimationFrame(() => focusInput(document.getElementById(id)));
  }
  function supplementInputs() {
    revealSupplementary("clinical-context");
  }
  function payload(regionId?: string): AnalyzeInput {
    return {
      mode: "live", clinicalContext: hasImages && omitHistory ? "" : clinicalContext,
      observations: hasImages ? "" : textOnly,
      physicianDrafts: snapshotDrafts(notes, images, regionId),
      bodyPart, anatomy: anatomy || "不明", laterality, projection, question, studyConfirmed, autoDetectStudy: hasImages && bodyPart === "部位不明",
      images: hasImages ? images.map(({ id, data, projection: view }) => ({ id, data, projection: view })) : undefined,
    };
  }
  // A review belongs to one exact request snapshot, never to subsequently edited state.
  function acceptStudyReview(statusCode: number, data: { code?: string; studyReview?: StudyReview }, input: AnalyzeInput, version: number, message?: ReadingMessage) {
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
    openPanel("findings"); setShowPrevious(false);
    setStudyConfirmed(false); setPendingReview({ review, input, version, message });
    setRunOutcome(canConfirm ? "confirmation" : "rejected");
    return true;
  }
  // Keep earlier conversations visible, without reusing their replies in a different study or report.
  function archiveMessages(history: ReadingMessage[]) {
    return history.map(message => message.archived || message.caseSubmission ? message : { ...message, archived: true });
  }
  function finishAnalysis(result: Analysis, input: AnalyzeInput, stages: AnalysisProgress[] = []) {
    setAnalysisInput(input);
    const previous = reports.active;
    const changedChatDraft = previous && !previous.analysis &&
      (!sameDrafts(previous.input.physicianDrafts, input.physicianDrafts) ||
        previous.input.clinicalContext !== input.clinicalContext);
    if (changedChatDraft) reports.invalidate();
    reports.finish(result, input, collectReviewPriorities(result).map(item => item.text));
    setAnalysisStale(false); setChatStudy(undefined);
    setCompletedRun({progress: stages, duration: performance.now() - runStartedAt.current});
    const trace = result.collaboration;
    setMessages(current => [...(analysis || changedChatDraft ? archiveMessages(current) : current).filter(message => !message.analysisSummary), {
      role: "assistant", physicianDrafts: input.physicianDrafts, historyOmitted: !input.clinicalContext && Boolean(clinicalContext.trim()), analysisSummary: true, textOnly: !input.images?.length, content: result.report.summary, model: result.model,
      usesImage: trace?.review.usesImage ?? hasImages,
      review: trace && !trace.isDemo ? { initial: trace.initial.summary, review: trace.review.agreements.join("；") || result.report.summary } : undefined,
    }]);
    setAnalysis(result); setRunOutcome("complete"); setSupplementaryOpen(false);
    if (!workbenchRoot.current?.querySelector(".reading-chat")?.getClientRects().length) {
      setTaskResult(hasImages ? "全片分析已完成" : "医师所见已整理");
    }
  }
  function materialSent(input: AnalyzeInput, kind: string) {
    if (!input.images?.length) return "已提交文字资料，未提供影像。";
    const publicOnly = host === "web" && images.every(image => !image.redacted && image.exampleSource?.data === image.data);
    return `${publicOnly ? "公开示例编号" : "影像"}已随${kind}提交。`;
  }
  async function submitAnalysis(input: AnalyzeInput, stayInPanel = false) {
    if (activeController.current || !checkDraftLength(input)) return;
    setRetryAnalysis(null);
    setFailedRequestId("");
    if (!stayInPanel) openPanel("conversation");
    setTaskResult(""); setShowPrevious(false); reports.stopEditing();
    setProgress([]); setElapsedMs(0); setPendingReview(null); setError(""); setChatError("");
    setStudyConfirmed(input.studyConfirmed === true); setInputNotice(""); setLoading(true); setRunOutcome("running");

    runStartedAt.current = performance.now();
    const version = ++requestVersion.current;
    const controller = new AbortController(); activeController.current = controller;
    let timedOut = false;
    let receivedResponse = false;
    let requestId: string | undefined;
    // A hard ceiling also covers a connection that never closes after a terminal event.
    const timeout = window.setTimeout(() => { timedOut = true; controller.abort(); }, 600_000);
    const current = () => !controller.signal.aborted && requestVersion.current === version;
    try {
      const body = serializeStudyRequest(input, images, host);
      checkAnalysisBody(body, analysisBodyLimit);
      commitSubmission();
      setDispatchNotice(materialSent(input, "全片分析"));
      setChatRequest(null);
      setMessages(current => {
        const sent: ReadingMessage = {
          role: "user", caseSubmission: true, ...submissionDetails(input),
          content: input.clinicalContext.trim() ? input.clinicalContext : (input.images?.length ? "已提交影像。" : "已提交医师所见。"),
        };
        return [sent, ...current.filter(message=>!message.caseSubmission)];
      });
      const headers: Record<string, string> = { "Content-Type": "application/json", Accept: "application/x-ndjson" };
      if (host === "web" && typeof globalThis.crypto !== "undefined") {
        requestId = Array.from(crypto.getRandomValues(new Uint8Array(8)), byte => byte.toString(16).padStart(2, "0")).join("");
        headers["X-Analysis-Id"] = requestId;
      }
      const response = await request("/api/analyze", { method: "POST", headers, body, signal: controller.signal });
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
        let stages: AnalysisProgress[] = [];
        type Terminal = { type: "result"; analysis: Analysis } | { type: "error"; error: string; code?: string; status?: number; studyReview?: StudyReview };
        let terminal: Terminal | null = null;
        const parseLine = (line: string) => {
          if (!line.trim()) return;
          if (line.length > 1048576 || ++events > 100) throw new Error("处理流超出读取范围，请重试。");
          if (terminal) throw new Error("处理流在结束事件后仍含数据，未采用本次结果。");
          const event = JSON.parse(line);
          if (!event || typeof event !== "object") throw new Error("处理流格式不完整，请重试。");
          if (event.type === "progress" && isProgress(event.progress)) {
            stages = [...stages.filter(item => item.stage !== event.progress.stage), { ...event.progress, model: event.progress.model ?? stages.find(item => item.stage === event.progress.stage)?.model }];
            if (current()) setProgress(stages);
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
        finishAnalysis(finalEvent.analysis, input, stages);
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
        finishAnalysis(data, input);
      }
    } catch (err) {
      if (requestVersion.current !== version || controller.signal.aborted && !timedOut) return;
      setRunOutcome("error");
      const failure = timedOut ? new AnalysisRequestError("等待超过 10 分钟，连接已结束，请稍后重试。", true) : analysisFailure(err, receivedResponse);
      setError(failure.message);
      setFailedRequestId(requestId ?? "");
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
    setTaskResult("本次分析已取消");
    setInputNotice("本次分析已取消，未生成新报告。可核实资料后重新提交。");
  }
  async function analyze() {
    if (busy || statusLoading) return;
    if (actionBlocker) {
      if (actionBlocker.target === "review") {
        openPanel("findings"); setShowPrevious(false);
        window.requestAnimationFrame(() => {
          const region = studyReviewRegion.current;
          focusInput(region?.querySelector<HTMLElement>("select:not(:disabled), input:not(:disabled), button:not(:disabled)") ?? region);
        });
      } else if (actionBlocker.target === "configuration") {
        openPanel("details");
        window.requestAnimationFrame(() => focusInput(configurationButton.current));
      } else revealSupplementary(actionBlocker.target);
      return;
    }
    if (canAnalyze) await submitAnalysis(payload());
  }
  function confirmStudy(selection: StudySelection, projections: { id: string; projection: string }[]) {
    if (!pendingReview || pendingReview.review.status !== "needs_confirmation" || pendingReview.version !== requestVersion.current || busy) return;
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
    const nextProjection = confirmedImages.every(image => image.projection === confirmedImages[0].projection)
      ? confirmedImages[0].projection : confirmedImages.some(image => image.projection === "体位不明") ? "体位不明" : "多体位";
    const changed = selection.bodyPart !== displayStudy.bodyPart || nextAnatomy !== displayStudy.anatomy ||
      selection.laterality !== displayStudy.laterality || nextProjection !== displayStudy.projection ||
      originalImages.some(image => image.projection !== views.get(image.id));
    const confirmed: ResolvedStudy = { ...selection, anatomy: nextAnatomy, projection: nextProjection, source: "user", images: projections };
    setChatStudy(confirmed);
    if (changed && (analysis || hasDraft)) {
      reports.invalidate(); setAnalysisStale(Boolean(analysis));
    }
    const input: AnalyzeInput = { ...pendingReview.input, ...selection, anatomy: nextAnatomy, projection: nextProjection, images: confirmedImages, studyConfirmed: true, autoDetectStudy: false };
    if (changed) {
      const globalChange = selection.bodyPart !== displayStudy.bodyPart || nextAnatomy !== displayStudy.anatomy || selection.laterality !== displayStudy.laterality;
      const updated = images.map(image => ({...image, projection: views.get(image.id) ?? image.projection}));
      setPhysician(state => reviseFilms(state, images, updated, undefined, globalChange));
      const validIds = new Set(originalImages.filter(image => image.projection === views.get(image.id)).map(image => image.id));
      input.physicianDrafts = globalChange ? undefined : input.physicianDrafts?.filter(note => note.imageId && validIds.has(note.imageId));
      if (!input.physicianDrafts?.length) input.physicianDrafts = undefined;
    }
    setBodyPart(nextPart); setProjection(nextProjection); setAnatomy(nextAnatomy === "不明" ? "" : nextAnatomy);
    setLaterality(selection.laterality as (typeof LATERALITY_OPTIONS)[number]);
    setImages((current) => current.map((image) => ({ ...image, projection: views.get(image.id) ?? image.projection })));
    // Pass callback values directly: React state above is not synchronously updated.
    if (pendingReview.message) void submitChat(input, pendingReview.message, changed);
    else {
      if (changed) setMessages(archiveMessages);
      void submitAnalysis(input);
    }
  }
  function dismissStudyReview() {
    setPendingReview(null); setRunOutcome(analysis ? "complete" : "idle"); setError("");
    setInputNotice("请核实并修改检查资料后重新提交。");
    revealSupplementary("body-part");
  }
  function selectRegion() {
    if (busy) return;
    if (!hasImages) { setUploadHint("局部分析"); return; }
    setMobileImage(true); setSelectRegionRequest(n => n + 1);
  }
  function sendChat() {
    if (busy || statusLoading) return;
    if (!hasImages && !analysis) { setUploadHint("上传影像"); return; }
    if (composingHistory) { if (!historySent) void analyze(); return; }
    const content = chatInput.trim();
    if (!content || chatInput.length > 2000) return;
    if (actionBlocker) { void analyze(); return; }
    const base = payload(region?.imageId);
    const input: AnalyzeInput = resolvedStudy ? {
      ...base, bodyPart: resolvedStudy.bodyPart, anatomy: resolvedStudy.anatomy, laterality: resolvedStudy.laterality,
      projection: resolvedStudy.projection, autoDetectStudy: false,
      images: base.images?.map(image => ({ ...image, projection: resolvedStudy.images.find(entry => entry.id === image.id)?.projection ?? image.projection })),
    } : base;
    void submitChat(input, {
      role: "user", content, region: region ?? undefined, imageIndex: region ? imageIndex : undefined, unanswered: true,
    });
  }
  async function submitChat(input: AnalyzeInput, sentMessage: ReadingMessage, studyChanged = false, stayInPanel = false) {
    if (activeController.current || !checkDraftLength(input)) return;
    const selection = sentMessage.region;
    const source = images.find(image => image.id === selection?.imageId);
    if (selection && !source) { setChatError("请选择本次检查中的影像区域。"); return; }
    const resumed = messages.at(-1) === sentMessage;
    const previous = resumed ? messages.slice(0, -1) : messages;
    const sent = { ...sentMessage, ...submissionDetails(input) };
    const history = [...(studyChanged ? archiveMessages(previous) : previous), sent];
    const compatible = (msg: ReadingMessage) => Boolean(msg.historyOmitted) === sent.historyOmitted &&
      sameDrafts(msg.physicianDrafts, input.physicianDrafts);
    const reportInput = reports.active?.input ?? analysisInput;
    const useCurrentReport = !studyChanged && !analysisStale && reportInput?.clinicalContext === input.clinicalContext &&
      sameDrafts(reportInput.physicianDrafts, input.physicianDrafts);
    const body: ChatInput = {
      ...input, intent: "ask",
      region: selection && source ? { id: selection.id, imageId: selection.imageId, ...normalizeRegion(selection, source) } : undefined,
      messages: history.filter(message => !message.archived && !message.caseSubmission && compatible(message) && (!message.unanswered || message === sent))
        .slice(-16).map(({ role, content }) => ({ role, content: content.slice(0, 6000) })),
      reportContext: useCurrentReport && (analysis || draft) ? JSON.stringify({
        draft, summary: analysis?.report.summary, findings: analysis?.report.findings,
        differentials: analysis?.report.differentials, collaboration: analysis?.collaboration,
      }).slice(0, 20000) : undefined,
    };
    if (!stayInPanel) openPanel("conversation");
    setTaskResult(""); setPendingReview(null); setStudyConfirmed(input.studyConfirmed === true);
    setRunOutcome(analysis ? "complete" : "idle");
    runStartedAt.current = performance.now(); setElapsedMs(0);
    setMessages(history); setChatRequest({ input, message: sent }); setChatLoading(true); setChatError(""); setInputNotice(""); setError("");
    if (!resumed) setChatInput("");
    const version = ++requestVersion.current;
    const controller = new AbortController(); activeController.current = controller;
    let receivedResponse = false;
    let timedOut = false;
    const timeout = window.setTimeout(() => { timedOut = true; controller.abort(); }, 600_000);
    try {
      const serialized = serializeStudyRequest(body, images, host);
      checkAnalysisBody(serialized, analysisBodyLimit);
      commitSubmission();
      setDispatchNotice(materialSent(input, selection ? "局部提问" : "追问"));
      const response = await request("/api/chat", { method: "POST", headers: { "Content-Type": "application/json" }, body: serialized, signal: controller.signal });
      receivedResponse = true;
      const data = await readBoundedJSON(response, controller.signal).catch(cause => {
        if (!response.ok && !controller.signal.aborted) throw analysisHttpError(response.status);
        throw cause;
      }) as ChatResult & { error?: string; code?: string; studyReview?: StudyReview };
      if (requestVersion.current !== version) return;
      controller.signal.throwIfAborted();
      if (!response.ok) {
        if (acceptStudyReview(response.status, data, input, version, sent)) {
          setChatRequest(null); setProgress([]); setElapsedMs(0); return;
        }
        throw analysisHttpError(response.status, data.error, data.code);
      }
      if (!data.reply?.trim()) throw new AnalysisRequestError("未收到回答，请重试。", true);
      if (data.study && !input.studyConfirmed && !analysis) setChatStudy(data.study);
      if (!workbenchRoot.current?.querySelector(".reading-chat")?.getClientRects().length) {
        setTaskResult(selection ? "局部提问已回复" : "已收到追问回复");
      }
      setChatRequest(null);
      setMessages([...history.slice(0, -1), { ...sent, unanswered: false }, {
        role: "assistant", physicianDrafts: input.physicianDrafts, historyOmitted: sent.historyOmitted, content: data.reply, model: data.model, usesImage: data.usesImage,
        region: selection, imageIndex: sentMessage.imageIndex,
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
    setTaskResult("本次提问已取消"); setInputNotice("本次提问已取消。"); setChatLoading(false);
  }
  const selectionRequired = bodyPart === "部位不明" && !hasImages;
  const customAnatomyRequired = Boolean(profile.allowCustomAnatomy) && (!anatomy.trim() || ["不明", "未知", "部位不明", "其他", "其他部位"].includes(anatomy.trim()));
  const canAnalyze = !textLimit && !pendingReview && !selectionRequired && !customAnatomyRequired && !busy && !statusLoading && !statusError && status.configured && (hasImages || Boolean(observations.trim()));
  const actionBlocker = pendingReview
    ? { target: "review", message: pendingReview.review.status === "needs_confirmation" ? "请在“AI 分析”中核对检查资料，再确认继续。" : "本次资料未通过核对，请在“AI 分析”中查看原因并返回修改。" }
    : textLimit ? textLimit
    : statusError ? { target: "configuration", message: statusError + "请重新连接。" }
    : !status.configured ? { target: "configuration", message: "模型尚未配置，请联系管理员；配置后可刷新状态。" }
    : selectionRequired ? { target: "body-part", message: "请上传影像；仅整理文字时，须先选择检查部位并填写人工观察。" }
    : customAnatomyRequired ? { target: "anatomy", message: "已选择其他部位，请填写具体解剖部位。" }
    : !hasImages && !observations.trim() ? { target: "observations", message: "未上传影像，请填写需要整理的人工观察。" }
    : null;
  const actionReadiness = loading ? "正在分析，可随时取消本次请求。"
    : chatLoading ? "正在生成追问回复，请等待完成后再提交。"
    : processing ? "正在本地处理影像，完成后即可继续。"
    : exampleLoading ? "正在载入公开示例，请等待图片处理完成。"
    : statusLoading ? "正在读取模型配置，请稍候。"
    : actionBlocker ? actionBlocker.message
    : hasImages ? "资料已就绪，可开始 AI 辅助分析；补充信息可选。" : "资料已就绪，将仅整理人工观察，不读取影像。";
  const analyzeLabel = pendingReview ? (pendingReview.review.status === "needs_confirmation" ? "去核对检查资料" : "查看资料问题") : statusLoading ? "读取模型配置中" : processing ? "正在处理影像" : exampleLoading ? "正在载入示例" : chatLoading ? "正在生成回复" : statusError ? "检查配置状态" : !status.configured ? "查看模型配置" : hasImages ? "开始 AI 辅助分析" : "整理医师所见";

  const connection = statusLoading || statusError || !status.configured ? (
    <div className="reading-connection" role="status">
      {statusLoading && <LoaderCircle size={14} className="spin" aria-hidden="true"/>}
      <span>{statusLoading ? "正在连接阅片服务，可先填写病史。" : (statusError || "模型尚未配置。") + "可继续编辑资料。"}</span>
      {!statusLoading && <button type="button" aria-label="重新连接" onClick={fetchStatus}><RotateCcw size={14}/>重新连接</button>}
    </div>
  ) : null;
  const outsideChat = !inspectorOpen || tab !== "conversation" || (shortScreen && mobileImage);
  const taskLabel = loading ? (hasImages ? "全片分析中" : "正在整理所见") : chatLoading ? "正在生成回复"
    : error ? (hasImages ? "全片分析未完成" : "文字整理未完成") : chatError ? "提问未完成" : taskResult;
  const retry = retryAnalysis && retryAnalysis.version === requestVersion.current ? () => void submitAnalysis(retryAnalysis.input, true)
    : chatRequest && chatError ? () => void submitChat(chatRequest.input, chatRequest.message, false, true) : undefined;
  const viewAnalysis = () => { setShowPrevious(Boolean(analysis && !pendingReview)); openPanel("findings"); };
  const visibleConnection = Boolean(connection);
  const editProjection = (next: string) => {
    pauseDrafts();
    editInput(setProjection, next);
    if (images.length === 1) setImages(current => current.map(image => ({ ...image, projection: next })));
  };
  const studyLabel = displayStudy.bodyPart === "部位不明" ? undefined
    : displayStudy.anatomy === "不明" ? displayStudy.bodyPart : displayStudy.anatomy || displayStudy.bodyPart;
  const studyCaption = [studyLabel, displayStudy.projection === "体位不明" ? "" : displayStudy.projection].filter(Boolean).join(" · ");
  const lastStage = progress.at(-1);
  const failureProgress = lastStage
    ? `最后收到的进度为“${lastStage.label}”（${lastStage.status === "done" ? "已完成" : "进行中"}）。`
    : "尚未收到服务端的处理进度。";
  const analysisErrorPanel = error && <div className="study-request-error">
    <div role="alert"><strong>{hasImages ? "全片分析未完成" : "文字整理未完成"}</strong><p>{error}</p>
      {runOutcome === "error" && <p>{failureProgress}</p>}
      {runOutcome === "error" && failedRequestId && <small>请求编号 <code>{failedRequestId}</code></small>}
    </div>
    {retryAnalysis && <button type="button" className="secondary-button" disabled={!canAnalyze} onClick={() => {
      if (canAnalyze && retryAnalysis.version === requestVersion.current) void submitAnalysis(retryAnalysis.input);
    }}><RotateCcw size={15} aria-hidden="true"/>重试本次分析</button>}
  </div>;

  return (
    <div className={`studio-workbench${inspectorOpen ? "" : " inspector-hidden"}`} ref={workbenchRoot}
      data-mobile-view={mobileImage ? "film" : tab} onInputCapture={() => { if (exampleError) setExampleError(undefined); }}>
      <header className="studio-titlebar" inert={helpOpen}>
        <div className="studio-identity" onClick={event => {
          if (host === "web" && leaveWarning && !event.metaKey && !event.ctrlKey && !window.confirm("本页还有未导出的内容。离开将清空当前病例，确定返回首页吗？")) event.preventDefault();
        }}><BrandLink><ScanLine size={17} aria-hidden="true"/><strong>阅片搭子</strong></BrandLink></div>
        <div className="studio-title-actions">
          <ModelWorkflow dispatchNotice={dispatchNotice} hasImages={hasImages} models={models} pipeline={status.pipeline ?? "single"} loading={statusLoading} failed={Boolean(statusError)} reason={status.reason} progress={progress} outcome={runOutcome}/>
          <button className="guide-button" aria-label="使用说明" title="使用说明" onClick={() => setHelpOpen(true)}><CircleHelp size={17}/></button>
          <button className="studio-inspector-toggle" aria-controls="studio-inspector" aria-expanded={inspectorOpen}
            aria-label={inspectorOpen ? "收起侧栏" : "展开侧栏"} title={inspectorOpen ? "收起侧栏" : "展开侧栏"}
            onClick={() => setInspectorOpen(!inspectorOpen)}><PanelRight size={19}/></button>
        </div>
      </header>
      <nav className="studio-mobile-tabs" aria-label="工作台视图" inert={helpOpen}>
        <button aria-pressed={mobileImage} onClick={() => setMobileImage(true)}>影像</button>
        <button aria-pressed={!mobileImage && tab !== "draft"} onClick={() => openPanel("conversation")}>对话</button>
        <button aria-label="报告" aria-pressed={!mobileImage && tab === "draft"} onClick={() => openPanel("draft")}>报告{reports.hasContent && <span className="reading-draft-dot"/>}</button>
      </nav>
      {outsideChat && taskLabel && !(tab === "findings" && inspectorOpen && !(shortScreen && mobileImage)) &&
        <div className="studio-task" role="status" inert={helpOpen} data-error={Boolean(error || chatError)}>
          {(loading || chatLoading) && <LoaderCircle className="spin" size={14} aria-hidden="true"/>}
          <span>{taskLabel}{(loading || chatLoading) && " · " + durationLabel(elapsedMs)}</span>
          <button onClick={() => openPanel("conversation")}>{error || chatError ? "查看原因" : "查看对话"}</button>
          {loading || chatLoading ? <button onClick={loading ? cancelAnalysis : cancelChat}>{loading ? "取消分析" : "取消提问"}</button>
            : retry ? <button disabled={!canAnalyze} onClick={retry}>{error ? "重试本次分析" : "重试本次提问"}</button>
              : taskResult && <button aria-label="关闭完成提示" onClick={() => setTaskResult("")}><X size={14}/></button>}
        </div>}
      <main id="workspace" className="studio-body" inert={helpOpen}>
        <section className="studio-imaging" aria-label="影像序列与阅片区">
          <RadiographUploader key={caseRevision} value={images} onChange={changeImages} projections={profile.projections}
            onActiveImageChange={setActiveImage} selectImageRequest={selectImageRequest} draftImageIds={draftImageIds} undoRevision={undoRevision}
            caseHasWork={caseHasWork} onNewCase={() => resetCase()}
            onOpenConversation={() => openPanel("conversation")} disabled={exampleLoading}
            onError={setUploadError} onProcessingChange={next => { setProcessing(next); if (next) setMobileImage(true); }} onSelectExample={loadExample} exampleTriggerRef={exampleTrigger}
            region={region} onRegionChange={handleRegionChange} locateRegion={locateRegion} selectRegionRequest={selectRegionRequest}
            examplesDisabled={busy} studyLabel={studyLabel} studyProjection={displayStudy.projection}/>
          {(exampleLoading || exampleError) && <div className="studio-image-notice" role={exampleError ? "alert" : "status"}>
            {exampleError ? <>{exampleError.message}<button onClick={() => void loadExample(exampleError.example)}>重新载入</button>
              <button aria-label="关闭示例错误提示" onClick={() => setExampleError(undefined)}><X size={14}/></button></> : "正在载入公开示例…"}
          </div>}
        </section>
        <aside id="studio-inspector" aria-label="检查侧栏" className="studio-inspector" hidden={!inspectorOpen} inert={exampleLoading}>
          {tab === "conversation" ? <>
            <div className="reading-header">
              <h2>阅片助手</h2>
              <button aria-label="报告" onClick={() => openPanel("draft")}><FileText size={16}/>报告{reports.hasContent && <span className="reading-draft-dot"/>}</button>
            </div>
            <button type="button" className="reading-case" aria-label="病例资料" onClick={() => openPanel("details")}>
              <span>{[studyCaption, hasImages ? `${images.length} 张影像` : "病例资料", !composingHistory && clinicalContext.trim() ? `病史：${clinicalContext}` : ""].filter(Boolean).join(" · ")}</span><ChevronDown size={16}/>
            </button>
            <ReadingChat messages={messages.map(m => ({...m, added: reports.contains(m), edited: reports.replyEdited(m)}))}
              atCapacity={images.length >= MAX_RADIOGRAPH_IMAGES} connection={connection}
              submissionBlocked={visibleConnection || Boolean(textLimit)} composingHistory={composingHistory} historySent={historySent} onEditHistory={supplementInputs}
              input={composingHistory ? (historySent ? "" : clinicalContext) : chatInput}
              onInput={composingHistory ? editClinicalContext : setChatInput} region={region} imageIndex={imageIndex}
              onSelectRegion={selectRegion} onSend={sendChat} onWriteDraft={()=>openNote()}
              attachments={<DraftAttachments images={images} notes={notes} regionId={region?.imageId}
                history={Boolean(clinicalContext.trim())} omitHistory={omitHistory} onHistory={setOmitHistory}
                textPending={Boolean(textOnly.trim())} onEdit={changeNote} onOpen={openNote}/>}
              onAttach={() => workbenchRoot.current?.querySelector<HTMLInputElement>(".ru-file-input")?.click()}
              uploadHint={uploadHint} onExample={() => { setMobileImage(true); exampleTrigger.current?.click(); }} onClearRegion={() => setRegion(null)}
              onLocate={selected => {
                locating.current = selected; setMobileImage(true);
                setLocateRegion(current => ({ region: selected, revision: (current?.revision ?? 0) + 1 }));
              }}
              onAdd={i => reports.add(messages[i], { ...payload(), physicianDrafts: messages[i].physicianDrafts, clinicalContext: messages[i].historyOmitted ? "" : clinicalContext }, resolvedStudy)} onDetails={viewAnalysis} busy={busy} hasImages={hasImages}>
              {materialChanged && !busy && !pendingReview && <div className="reading-notice">随发资料已修改，已有报告保留原稿。
                <button type="button" className="reading-version" onClick={() => void analyze()}>重新分析</button></div>}
              {reports.versionNotice && !analysisStale && <button type="button" className="reading-version" onClick={() => openPanel("draft")}>{reports.versionNotice}　查看报告</button>}
              {analysisStale && <div className="reading-notice" role="status">已更新检查资料，原报告已过期。
                {analysis && !pendingReview && <button type="button" className="reading-version" onClick={viewAnalysis}>查看上次分析</button>}
                <button type="button" className="reading-version" disabled={busy} onClick={() => void analyze()}>重新分析</button>
              </div>}
              {textLimit && !(composingHistory && textLimit.target === "clinical-context" && !historySent) && <button className="reading-version" onClick={() => revealSupplementary(textLimit.target)}>{textLimit.message} 修改资料</button>}
              {pendingReview && <button className="secondary-button" onClick={() => openPanel("findings")}>核对检查资料</button>}
              {analysisErrorPanel}
              {chatError && <p className="error-message" role="alert">{chatError}</p>}
              {chatRequest && !busy && !pendingReview && <button type="button" className="secondary-button" disabled={!canAnalyze}
                onClick={() => void submitChat(chatRequest.input, chatRequest.message)}>重试本次提问</button>}
              {historySent && !analysis && !busy && !pendingReview && !error && (runOutcome === "cancelled" || runOutcome === "error") &&
                <button type="button" className="secondary-button" onClick={() => void analyze()}>重新分析</button>}
              {inputNotice && <p role="status" className="reading-notice">{inputNotice}</p>}
              {(loading || (error && runOutcome === "error")) && <RunProgress progress={progress} outcome={runOutcome} elapsedMs={elapsedMs} compact/>}
              {(chatLoading || loading) && <div className="reading-wait" role="status"><LoaderCircle size={14} className="spin"/>{loading ? (hasImages ? "正在分析全片…" : "正在整理医师所见…") : "正在核对资料并生成回答…"}
                <button onClick={loading ? cancelAnalysis : cancelChat}>{loading ? "取消分析" : "取消提问"}</button>
              </div>}
            </ReadingChat>
          </> : <button className="reading-back" onClick={() => openPanel("conversation")}><ChevronLeft size={16}/>返回阅片助手</button>}
          {tab === "physician" && hasImages && <PhysicianEditor images={images} notes={notes} target={noteTarget} onTarget={openNote}
            onEdit={changeNote} onDone={()=>openPanel("conversation")} pendingText={textOnly} onConvert={convertText} running={loading || chatLoading}/>}
          <section id="details-panel" aria-label="病例资料" className="studio-panel" hidden={tab !== "details"}>
            <div className="studio-panel-heading"><div><h2>病例资料</h2>{studyCaption && <p>{studyCaption}</p>}</div></div>
            <div className="studio-panel-content">
              {(statusError || !statusLoading && !status.configured) && <div className="studio-connection" role="status">
                <span>{statusError || "模型尚未配置"}</span>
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
                  <label className="field-label" htmlFor="anatomy">具体部位{profile.allowCustomAnatomy ? <input id="anatomy" value={anatomy} disabled={processing} maxLength={40} placeholder="填写具体解剖部位，最多 40 字" onChange={(event) => {pauseDrafts(); editInput(setAnatomy, event.target.value);}}/> : <div className="select-wrap"><select id="anatomy" value={anatomy} disabled={processing || bodyPart === "部位不明"} onChange={(event) => {pauseDrafts(); editInput(setAnatomy, event.target.value);}}><option value="">{bodyPart === "部位不明" ? "随影像识别" : "待核实"}</option>{profile.anatomies.map((item) => <option key={item}>{item}</option>)}</select><ChevronDown size={13} aria-hidden="true"/></div>}</label>
                </div>
                <div className="field-row">
                  <label className="field-label" htmlFor="laterality">左右侧<div className="select-wrap"><select id="laterality" value={laterality} disabled={processing} onChange={(event) => { pauseDrafts(); invalidateInput(); setLaterality(event.target.value as (typeof LATERALITY_OPTIONS)[number]); }}>{lateralities.map((item) => <option key={item} value={item}>{item === "不明" ? "自动识别 / 未提供" : item}</option>)}</select><ChevronDown size={13} aria-hidden="true"/></div></label>
                  <label className="field-label" htmlFor="exam-projection">检查整体体位<div className="select-wrap"><select id="exam-projection" value={projection} disabled={processing} onChange={(event) => editProjection(event.target.value)}>{projection === "多体位" && <option>多体位</option>}{profile.projections.map((item) => <option key={item} value={item}>{projectionLabel(item, true)}</option>)}</select><ChevronDown size={13} aria-hidden="true"/></div></label>
                </div>

              </fieldset>
              <div className="card clinical-card" id="clinical-information">
                <div className="card-toolbar"><span><ClipboardCheck size={16}/>临床资料</span></div>
                <div className="clinical-fields">
                  <label className="field-label" htmlFor="clinical-context">症状与病史<textarea id="clinical-context" value={clinicalContext} rows={3} aria-invalid={clinicalContext.length > 3000} onChange={(event) => editClinicalContext(event.target.value)} placeholder="填写症状、病程、相关病史及检查目的。请勿填写姓名、住院号等个人信息。"/><LengthHint value={clinicalContext} limit={3000}/></label>
                  <label className="field-label" htmlFor="observations">医师初步所见<textarea id="observations" value={observations} rows={4} aria-invalid={observations.length > 4000} onChange={(event) => hasImages ? changeNote(STUDY, {text:event.target.value}) : editInput(setTextOnly, event.target.value)} placeholder={hasImages ? "记录您已注意到的位置、范围、形态、密度变化等征象，可留空。" : "未上传影像时，请填写需要整理的人工观察；模型不会自行读取或补全影像征象。"}/></label>
                  <LengthHint value={observations} limit={4000}/>
                  {hasImages && textOnly.trim() && <button type="button" className="physician-restore" onClick={()=>openNote(STUDY)}>查看导入影像前的文字记录</button>}
                  {hasImages && notes[STUDY]?.changed && <button type="button" className="physician-restore" onClick={()=>openNote(STUDY)}>影像已变更，核对综合稿</button>}
                  <label className="field-label"><span className="clinical-section-title">需重点关注的问题</span><span className="optional">选填</span><input id="case-question" value={question} aria-invalid={question.length > 1000} onChange={(event) => editInput(setQuestion, event.target.value)} placeholder="例如：哪些影像细节需要进一步确认？"/><LengthHint value={question} limit={1000}/></label>
                </div>
              </div>
              </div>
              </details>
              {inputNotice && <p role="status" className="reading-notice">{inputNotice}</p>}
              <div className="input-action-bar">
              <DraftAttachments images={images} notes={notes} history={Boolean(clinicalContext.trim())} omitHistory={omitHistory}
                onHistory={setOmitHistory} textPending={Boolean(textOnly.trim())} onEdit={changeNote} onOpen={openNote}/>
              <ul className="completeness-chips" aria-label="资料填写情况">{completeness.map((item) => <li key={item.label} className={item.present ? "present" : "missing"}>{item.present ? <Check size={12} aria-hidden="true"/> : <span className="presence-dot" aria-hidden="true"/>}{item.label}<span className="visually-hidden">{item.present ? "已提供" : "未提供"}</span></li>)}</ul>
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
                </div> : error && !showPrevious ? <div className="study-review-scroll" role="region" aria-label="提交失败详情" tabIndex={0}>{analysisErrorPanel}<RunProgress progress={progress} outcome={runOutcome} elapsedMs={elapsedMs} compact/></div> : (loading || runOutcome === "cancelled") && !showPrevious ? <div className="study-review-scroll" role="region" aria-label="实时处理进度" tabIndex={0}><RunProgress progress={progress} outcome={runOutcome} elapsedMs={elapsedMs}/></div> : !analysis ? <div className="studio-empty">
                  <h3>开始本次分析</h3><p>{inputNotice || "在病例资料中核对输入并提交后，这里会显示分析进度和结果。"}</p>
                  <button className="secondary-button" onClick={() => openPanel("details")}>前往病例资料<ArrowRight size={14}/></button>
                </div> : <>
                  {analysisStale && <p role="status" className="reading-notice">检查资料已更新。下方为上次分析，仅供对照。</p>}
                  {(error || loading || runOutcome === "cancelled") && <p className="reading-notice">下方为上次完成的分析。返回对话可查看最新进度。</p>}
                  <div className="result-topline"><span className={`result-mode ${analysis.mode}`}><span/>{analysis.mode === "demo" ? "预设教学示例" : "实时模型输出"}</span><span>{analysis.mode === "demo" ? "未进行图像推理" : hasImages ? "待医师复核" : "仅整理文字 · 未读取影像"}</span></div>
                  <div className="result-exam-context"><strong>{examLabel}</strong><span>{hasImages ? `${images.length} 张影像` : "无影像输入"} · {projectionLabel(resultStudy.projection)}{resultStudy.source === "model" ? " · 自动识别，待核实" : ""}</span></div>
                  <div className="result-body">
                    <RunProgress progress={completedRun?.progress ?? progress} outcome="complete" elapsedMs={completedRun?.duration ?? elapsedMs} compact/>
                    <DraftComparisonPanel drafts={analysisInput?.physicianDrafts} comparisons={analysis.report.draftComparison} images={analysisInput?.images ?? []}/>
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
                    <button className="secondary-button next-button" onClick={() => openPanel("draft")}><FileText size={15}/>查看并编辑报告草稿<ArrowRight size={14}/></button>
                  </div>
                  <div className="result-footer"><span>{displayTime(analysis.generatedAt)}</span></div></>}
            </div>
          </section>
          <ReportPanel reports={reports} hidden={tab !== "draft"} busy={busy} studyCaption={studyCaption}
            hasImages={hasImages} onWriteDraft={()=>openNote()} onTextOnly={()=>revealSupplementary("observations")}/>
        </aside>
      </main>
      {helpOpen && <div className="modal-backdrop" onClick={(event) => { if (event.target === event.currentTarget) setHelpOpen(false); }}>
        <section ref={helpModal} className="help-modal" role="dialog" aria-modal="true" aria-labelledby="help-title">
          <button className="modal-close icon-button" aria-label="关闭使用指南" onClick={() => setHelpOpen(false)}><X size={20}/></button>
          <div className="help-heading"><span className="modal-icon"><BookOpen size={25}/></span><h2 id="help-title">使用说明</h2></div>
          <ol className="help-steps" data-help-motion>
            <li><strong>开始一个病例</strong><p>上传 X 光片或选择教学示例。“本例补片”可为同一次检查添加影像，最多 4 张。换到下一例时点“新建病例”。每张缩略图旁都可以删除影像。</p></li>
            <li><strong>分析与提问</strong><p>导入影像后，可补充病史或修改教学示例的模拟病史。点击发送或按 Enter 开始全片分析，病史可留空。想看某个位置时，点击“局部分析”，在原片上圈选区域，再输入问题并发送。全片分析完成后也可直接追问。</p></li>
            <li><strong>写草稿</strong><p>导入影像后点“写草稿”，为当前图或整次检查记录所见。发送前可取消附带个别草稿。有稿时 AI 先独立读片，再与随发原稿对照。换片后请核对标记的草稿。</p></li>
            <li><strong>核对与导出</strong><p>点击“加入报告草稿”保留选中的回答。在右上角“报告”中编辑、复核并导出 PDF 或 TXT。</p></li>
          </ol>
          <details className="help-details">
            <summary>文件要求与其他说明</summary>
            <p>普通图片支持 PNG、JPEG、WebP，每张不超过 8 MiB。DICOM 原文件不超过 64 MiB，仅支持单帧 CR/DX 原生未压缩灰度片，其中 DX 限 For Presentation 类型。处理后的图片合计不超过 8 MiB。</p>
            <p>工作台仅支持普通 X 光，不支持 CT、MRI、乳腺摄影、牙科专用影像或透视。类别不支持、不可读或部位冲突的影像需更换或补正；资料待确认时，您需对照原图核实后继续。</p>
            <p>如需整理文字，可在“病例资料”中选择检查部位、填写人工观察，再点击“整理医师所见”。资料更改后旧报告会标为过期，可查看旧版或重新分析。草稿修改后需再次复核，导出文件保留当前复核状态。</p>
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

function ModelWorkflow({ models, pipeline, loading, failed, reason, hasImages, progress, outcome, dispatchNotice }: { dispatchNotice: string; progress: AnalysisProgress[]; outcome: RunOutcome; hasImages: boolean; models: ModelStatus[]; pipeline: "single" | "dual"; loading: boolean; failed: boolean; reason?: string }) {
  const vision = models.find((model) => model.role === "vision");
  const review = pipeline === "single" ? vision : models.find((model) => model.role === "review");
  const configurationKnown = !loading && !failed;
  const visionInputKnown = configurationKnown && vision?.configured;
  const reviewInputKnown = configurationKnown && review?.configured;
  const cards = [
    { role: "vision" as const, icon: ScanLine, model: vision, enabled: true,
      title: !visionInputKnown ? "模型分析" : pipeline === "single" ? vision.imageInput ? "影像分析与报告" : "文字分析与报告" : vision.imageInput ? "AI 初步分析" : "首轮文字整理",
      detail: !visionInputKnown ? "模型分工与支持的输入需在配置确认后显示。" : vision.imageInput ? "根据本次影像及临床资料生成初步影像描述，并提示图像质量限制和不确定内容。" : "整理人工观察与临床文字，不读取影像。",
      inputKind: !visionInputKnown ? "待配置确认" : vision.imageInput ? "影像与临床文字" : "仅人工观察与临床文字" },
    { role: "review" as const, icon: Layers3, model: review, enabled: true,
      title: pipeline === "single" ? "随稿时由同一模型复核" : !reviewInputKnown ? "AI 二次核查" : review.imageInput ? "AI 二次核查" : "AI 二次核查（仅文字）",
      detail: !reviewInputKnown ? "模型分工与支持的输入需在配置确认后显示。" : pipeline === "single" ? "附带医师草稿时，模型先独立观察影像，第二轮再读取原稿并对照。未附稿时直接分析。" : review.imageInput ? "根据同一组影像、初步分析及临床资料，核查分析结果，列出一致结论、差异和待确认事项。此步骤不代表医师复核。" : "仅复核首轮候选观察与临床文字，不读取原始影像。",
      inputKind: !reviewInputKnown ? "待配置确认" : review.imageInput ? "同一组影像、首轮候选观察与临床文字" : "仅首轮候选观察与临床文字" },
  ];
  const materialNotice = dispatchNotice
    ? dispatchNotice + (outcome === "idle" && hasImages ? "当前资料尚未完成全片分析。" : "")
    : hasImages ? "影像已载入，尚未提交。发送时会一起提交本次资料。"
    : "尚未载入影像。仅整理医师所见时只提交文字。";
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
        {enabled && <p className="model-call-status">{hasImages ? "全片分析" : "文字整理"}：{modelCallLabel(role, progress, outcome, pipeline)}</p>}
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
  return <div className="collaboration-panel"><div className="collaboration-notice"><Info size={15}/><p>{trace.isDemo ? "以下初读与复核记录均为预设文本，未调用模型或分析影像。" : "保留两阶段输出供逐项核查。请对照原始影像核实两轮意见，分歧也不能通过简单投票解决。"}</p></div><div className="collaboration-stage"><div className="collaboration-stage-heading"><span>01</span><div><h3>初读记录</h3><p>{trace.initial.model}</p></div><span className="input-kind-tag">{trace.isDemo ? "预设文本" : imageInputLabel(hasImages, trace.initial.usesImage)}</span></div><p className="initial-summary">{trace.initial.summary}</p><details className="collaboration-details"><summary>查看初读观察与质量限制<ChevronDown size={13}/></summary><ul className="plain-list">{trace.initial.quality.map((item, index) => <li key={index}>{item}</li>)}</ul><div className="findings-list">{trace.initial.findings.map((item, index) => <div className="finding-item" key={index}><span className="region-tag">{item.region}</span><p>{item.observation}</p><dl><dt>依据</dt><dd>{item.basis}</dd><dt>待核实</dt><dd>{item.uncertainty}</dd></dl></div>)}</div><div className="initial-limitations"><strong>初读局限</strong><ul className="plain-list">{trace.initial.limitations.map((item, index) => <li key={index}>{item}</li>)}</ul></div></details></div><div className="collaboration-stage"><div className="collaboration-stage-heading"><span>02</span><div><h3>复核记录</h3><p>{trace.review.model}</p></div><span className="input-kind-tag">{trace.isDemo ? "预设文本" : imageInputLabel(hasImages, trace.review.usesImage)}</span></div>{!trace.isDemo && (!hasImages || trace.review.usesImage === false) && <p className="text-review-note">复核模型未读取影像，只核对初读文字与临床资料，不能视为第二次独立读片。</p>}<div className="agreement-block"><h4><CheckCheck size={15}/>一致意见<span>仍需核实</span></h4>{trace.review.agreements.length ? <ul className="plain-list">{trace.review.agreements.map((item, index) => <li key={index}>{item}</li>)}</ul> : <p className="trace-empty">本次未列出明确一致意见。</p>}</div><div className="disagreement-block"><h4><Focus size={15}/>需处理的分歧<span>{trace.review.disagreements.length} 项</span></h4>{trace.review.disagreements.length ? <div className="disagreement-list">{trace.review.disagreements.map((item, index) => <article key={index} className="disagreement-item"><h5>{item.topic}</h5><dl><dt>初读</dt><dd>{item.initial}</dd><dt>复核</dt><dd>{item.review}</dd></dl><p><ClipboardCheck size={13}/><span><strong>人工核实</strong>{item.action}</span></p></article>)}</div> : <p className="trace-empty">未列出分歧，不代表两阶段结论已被证实。</p>}</div><div className="unresolved-block"><h4><CircleHelp size={15}/>仍无法确定</h4>{trace.review.unresolved.length ? <ul className="plain-list">{trace.review.unresolved.map((item, index) => <li key={index}>{item}</li>)}</ul> : <p className="trace-empty">本次未单列待确认事项，仍需核对影像质量与缺失信息。</p>}</div></div><div className="trace-boundary"><ShieldCheck size={15}/><p>查看“AI 分析结果”中的信息缺口和参考资料，再对照原始资料完成报告复核。外部参考资料不构成本例诊断证据。</p></div></div>;
}
