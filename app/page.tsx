"use client";
/* eslint-disable @next/next/no-img-element -- Private, browser-generated data URLs must stay out of image optimization services. */

import { useEffect, useRef, useState, type ChangeEvent, type DragEvent, type KeyboardEvent as ReactKeyboardEvent } from "react";
import Link from "next/link";
import dynamic from "next/dynamic";
import {
  ArrowDownToLine, ArrowRight, BookOpen, Check, CheckCheck,
  ChevronDown, CircleHelp, ClipboardCheck,
  FileImage, FileText, Focus, ImagePlus, Info, Layers3, LoaderCircle,
  LockKeyhole, MessageSquare, RotateCcw, ScanLine, Send, ShieldCheck,
  Upload, X, ZoomIn,
} from "lucide-react";

// GSAP initializes a timer on import. Keep its module out of Workers SSR.
const WorkbenchMotion = dynamic(() => import("@/components/workbench-motion"), { ssr: false });

type Mode = "demo" | "live";
type ResultTab = "findings" | "draft" | "chat";
type ModelStatus = { role: "vision" | "review"; label: string; provider: string; model: string; configured: boolean; imageInput: boolean };
type Status = { configured: boolean; model: string; provider: string; reason?: string; pipeline?: "single" | "dual"; models?: ModelStatus[]; dataRecipients?: string[] };
type Message = { role: "user" | "assistant"; content: string; model?: string; usesImage?: boolean };
type Analysis = {
  mode: Mode; model: string; generatedAt: string;
  outputStyle?: "concise";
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
type UploadedImage = { data: string; name: string; width: number; height: number; originalSize: number; processedSize: number };
const EMPTY_STATUS: Status = { configured: false, model: "", provider: "DeepSeek" };
const CHAT_SUGGESTIONS = ["请解释主要影像观察与鉴别思路之间的联系。", "哪些结论仍缺乏依据，为什么不能确定？", "请说明优先人工复核事项的原因。"];

function bytes(value: number) { return value >= 1048576 ? `${(value / 1048576).toFixed(1)} MB` : `${Math.round(value / 1024)} KB`; }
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
async function prepareImage(file: File): Promise<UploadedImage> {
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) throw new Error("请上传 PNG、JPEG 或 WebP 图片。当前原型不支持 DICOM。 ");
  if (file.size > 8 * 1024 * 1024) throw new Error("图片不能超过 8 MB，请先导出较小的脱敏图片。");
  const temporaryUrl = URL.createObjectURL(file);
  try {
    const source = new Image();
    source.src = temporaryUrl;
    await source.decode();
    if (source.width < 16 || source.height < 16) throw new Error("图片尺寸过小，请选择可清晰查看的影像。");
    const scale = Math.min(1, 2000 / Math.max(source.width, source.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(source.width * scale);
    canvas.height = Math.round(source.height * scale);
    const context = canvas.getContext("2d");
    if (!context) throw new Error("当前浏览器无法处理图片，请更换浏览器后重试。");
    context.fillStyle = "#000000";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(source, 0, 0, canvas.width, canvas.height);
    const data = canvas.toDataURL("image/jpeg", 0.9);
    return { data, name: file.name, width: canvas.width, height: canvas.height, originalSize: file.size, processedSize: Math.round((data.length - data.indexOf(",") - 1) * 0.75) };
  } catch (err) {
    if (err instanceof Error && !err.message.includes("encoding")) throw err;
    throw new Error("无法读取此图片，请确认文件完整后重新上传。");
  } finally { URL.revokeObjectURL(temporaryUrl); }
}

export default function Home() {
  const [clinicalContext, setClinicalContext] = useState("");
  const [observations, setObservations] = useState("");
  const [projection, setProjection] = useState("体位不明");
  const bodyPart = "胸部";
  const [question, setQuestion] = useState("");
  const [uploaded, setUploaded] = useState<UploadedImage | null>(null);
  const [status, setStatus] = useState<Status>(EMPTY_STATUS);
  const [statusLoading, setStatusLoading] = useState(true);
  const [statusError, setStatusError] = useState("");
  const [consent, setConsent] = useState(false);
  const [analysis, setAnalysis] = useState<Analysis | null>(null);
  const [draft, setDraft] = useState("");
  const [reviewed, setReviewed] = useState(false);
  const [loading, setLoading] = useState(false);
  const [processing, setProcessing] = useState(false);
  const [error, setError] = useState("");
  const [tab, setTab] = useState<ResultTab>("findings");
  const [messages, setMessages] = useState<Message[]>([]);
  const [chatInput, setChatInput] = useState("");
  const [chatLoading, setChatLoading] = useState(false);
  const [chatError, setChatError] = useState("");
  const [dragOver, setDragOver] = useState(false);
  const [zoomed, setZoomed] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [brightness, setBrightness] = useState(100);
  const [contrast, setContrast] = useState(100);
  const workbenchRoot = useRef<HTMLDivElement>(null);
  const uploadInput = useRef<HTMLInputElement>(null);
  const requestVersion = useRef(0);
  const activeController = useRef<AbortController | null>(null);
  const chatBottom = useRef<HTMLDivElement>(null);
  const chatScroll = useRef<HTMLDivElement>(null);
  const inputScroll = useRef<HTMLDivElement>(null);
  const helpModal = useRef<HTMLElement>(null);
  const imageModal = useRef<HTMLDivElement>(null);
  const clinicalInput = useRef<HTMLTextAreaElement>(null);
  const resultHeading = useRef<HTMLHeadingElement>(null);
  const busy = loading || chatLoading || processing;
  const models: ModelStatus[] = status.models ?? [{ role: "vision", label: "影像辅助模型", provider: status.provider, model: status.model, configured: status.configured, imageInput: true }];
  const recipients = status.dataRecipients?.length ? status.dataRecipients.join("、") : [...new Set(models.filter((model) => model.configured).map((model) => model.provider))].join("、");
  const imageStyle = { filter: `brightness(${brightness}%) contrast(${contrast}%)` };
  const reviewPriorities = analysis ? collectReviewPriorities(analysis) : [];
  const completeness = [
    { label: "影像", present: Boolean(uploaded) },
    { label: "体位", present: Boolean(projection) && projection !== "体位不明" },
    { label: "临床背景", present: Boolean(clinicalContext.trim()) },
    { label: "医师观察", present: Boolean(observations.trim()) },
  ];

  async function fetchStatus() {
    setStatusLoading(true); setStatusError("");
    try {
      const response = await fetch("/api/status", { cache: "no-store" });
      if (!response.ok) throw new Error("暂时无法读取模型状态");
      setStatus(await response.json()); setConsent(false);
    } catch { setStatus(EMPTY_STATUS); setStatusError("模型配置状态读取失败，可重试。"); }
    finally { setStatusLoading(false); }
  }
  useEffect(() => {
    let cancelled = false;
    fetch("/api/status", { cache: "no-store" }).then(async (response) => {
      if (!response.ok) throw new Error("无法读取模型状态");
      const data = await response.json() as Status;
      if (!cancelled) setStatus(data);
    }).catch(() => { if (!cancelled) setStatusError("模型配置状态读取失败，可重试。"); }).finally(() => { if (!cancelled) setStatusLoading(false); });
    return () => { cancelled = true; activeController.current?.abort(); };
  }, []);
  useEffect(() => {
    if (tab !== "chat") return;
    if (isDesktopWorkbench()) chatScroll.current?.scrollTo({ top: chatScroll.current.scrollHeight, behavior: scrollBehavior() });
    else if (messages.length) chatBottom.current?.scrollIntoView({ behavior: scrollBehavior(), block: "nearest" });
  }, [messages, tab]);
  useEffect(() => {
    if (analysis) resultHeading.current?.focus({ preventScroll: true });
  }, [analysis]);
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
    if (!helpOpen && !zoomed) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const previousFocus = document.activeElement as HTMLElement | null;
    const dialog = helpOpen ? helpModal.current : imageModal.current;
    const focusable = dialog?.querySelectorAll<HTMLElement>('button:not([disabled]), a[href], input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex="0"]');
    focusable?.[0]?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") { setHelpOpen(false); setZoomed(false); }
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
  }, [helpOpen, zoomed]);

  function navigateResultTabs(event: ReactKeyboardEvent<HTMLDivElement>) {
    const tabs: ResultTab[] = ["findings", "draft", "chat"];
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const index = tabs.indexOf(tab);
    const next = event.key === "Home" ? tabs[0]
      : event.key === "End" ? tabs[tabs.length - 1]
      : tabs[(index + (event.key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length];
    setTab(next);
    document.getElementById(`${next}-tab`)?.focus();
  }

  function clearResult() {
    requestVersion.current += 1;
    activeController.current?.abort();
    setAnalysis(null); setDraft(""); setReviewed(false); setError("");
    setMessages([]); setChatInput(""); setChatError(""); setLoading(false); setChatLoading(false); setTab("findings");
  }
  async function upload(file?: File) {
    if (!file) return;
    clearResult(); setProcessing(true); setConsent(false);
    try {
      const prepared = await prepareImage(file);
      setUploaded(prepared); setBrightness(100); setContrast(100);
    } catch (err) { setError(err instanceof Error ? err.message : "图片处理失败，请重试。"); }
    finally { setProcessing(false); if (uploadInput.current) uploadInput.current.value = ""; }
  }
  function dropImage(event: DragEvent<HTMLDivElement>) { event.preventDefault(); setDragOver(false); if (!busy) void upload(event.dataTransfer.files[0]); }
  function editInput(setter: (value: string) => void, value: string) { clearResult(); setter(value); }
  function supplementInputs() {
    const information = document.getElementById("clinical-information");
    if (isDesktopWorkbench() && inputScroll.current && clinicalInput.current) {
      const container = inputScroll.current;
      const target = clinicalInput.current;
      const offset = Math.max(16, (container.clientHeight - target.offsetHeight) / 2);
      container.scrollTo({ top: container.scrollTop + target.getBoundingClientRect().top - container.getBoundingClientRect().top - offset, behavior: scrollBehavior() });
    } else information?.scrollIntoView({ behavior: scrollBehavior(), block: "center" });
    clinicalInput.current?.focus({ preventScroll: true });
  }
  function payload() {
    return { mode: "live", imageData: uploaded?.data, clinicalContext, observations, bodyPart, projection, question, consent };
  }
  async function analyze() {
    clearResult(); setLoading(true);
    const version = requestVersion.current;
    const controller = new AbortController(); activeController.current = controller;
    try {
      const response = await fetch("/api/analyze", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload()), signal: controller.signal });
      const data = await response.json() as Analysis & { error?: string };
      if (!response.ok) throw new Error(data.error || "本次分析未完成，请重试。");
      if (requestVersion.current !== version) return;
      setAnalysis(data); setDraft(data.report.draft); setTab("findings");
    } catch (err) {
      if (controller.signal.aborted) return;
      setError(err instanceof Error ? err.message : "连接中断，请稍后重试。");
    } finally { if (requestVersion.current === version) setLoading(false); }
  }
  async function sendChat(event?: React.FormEvent, suggested?: string) {
    event?.preventDefault();
    const content = (suggested ?? chatInput).trim();
    if (!content || chatLoading || !analysis) return;
    const next: Message[] = [...messages, { role: "user", content }];
    setChatLoading(true); setChatError(""); setChatInput("");
    const version = requestVersion.current;
    const controller = new AbortController(); activeController.current = controller;
    try {
      const reportContext = JSON.stringify({ label: "当前分析及用户编辑草稿，均为待人工复核上下文", summary: analysis.report.summary, findings: analysis.report.findings, differentials: analysis.report.differentials, collaboration: analysis.collaboration, draft }).slice(0, 20000);
      const response = await fetch("/api/chat", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...payload(), messages: next.map(({ role, content }) => ({ role, content })), reportContext }), signal: controller.signal });
      const data = await response.json() as { reply: string; error?: string; model?: string; usesImage?: boolean };
      if (!response.ok) throw new Error(data.error || "追问未完成，请重试。");
      if (requestVersion.current !== version) return;
      setMessages([...next, { role: "assistant", content: data.reply, model: data.model, usesImage: data.usesImage }]);
    } catch (err) {
      if (controller.signal.aborted) return;
      setChatError(err instanceof Error ? err.message : "追问未完成，请稍后重试。"); setChatInput(content);
    } finally { if (requestVersion.current === version) setChatLoading(false); }
  }
  function exportReport() {
    if (!analysis) return;
    const { report } = analysis;
    const trace = analysis.collaboration;
    const collaborationText = trace ? ["", "【初读与复核记录】", trace.isDemo ? "预设文本协作示例，未调用模型、未分析影像。" : "以下保留两阶段输出，不代表独立诊断或临床验证。", `初读模型：${trace.initial.model}`, `初读输入：${trace.isDemo ? "预设文本" : trace.initial.usesImage === false ? "仅文字，未读取影像" : "影像与文字"}`, `初读总结：${trace.initial.summary}`, "初读质量限制：", ...trace.initial.quality.map((item) => `· ${item}`), "初读观察：", ...trace.initial.findings.map((item) => `· ${item.region}：${item.observation}\n  依据：${item.basis}\n  待核实：${item.uncertainty}`), "初读局限：", ...trace.initial.limitations.map((item) => `· ${item}`), `复核模型：${trace.review.model}`, `复核输入：${trace.isDemo ? "预设文本" : trace.review.usesImage ? "影像与文本" : "仅文本，不进行二次读片"}`, "一致意见（不等于事实已证实）：", ...trace.review.agreements.map((item) => `· ${item}`), "分歧与处理建议：", ...(trace.review.disagreements.length ? trace.review.disagreements.map((item) => `· ${item.topic}\n  初读：${item.initial}\n  复核：${item.review}\n  人工核实：${item.action}`) : ["未列出分歧，不代表结果正确。"]), "仍无法确定：", ...trace.review.unresolved.map((item) => `· ${item}`)] : [];
    const content = ["胸部影像辅助判读记录", "阅片搭子 · 教学科研原型", "", `运行模式：${analysis.mode === "demo" ? "预设文本示例，未进行图像推理" : "实时模型辅助分析"}`, `模型：${analysis.model}`, `生成时间：${displayTime(analysis.generatedAt)}`, `部位与体位：${bodyPart} / ${projection}`, `人工复核状态：${reviewed ? "用户已勾选人工复核（不代表医师签署）" : "尚未人工复核"}`, "", "【报告草稿】", draft, ...collaborationText, "", "【优先复核】", ...report.priorityReview.map((item) => `· ${item}`), "", "【待使用者补充的信息】", ...report.questions.map((item) => `· ${item}`), "", "【局限与不确定性】", ...report.limitations.map((item) => `· ${item}`), "", "【参考资料】", ...report.references.map((item) => `${item.title}\n${item.url}\n${item.note}`), "", "本文件为教学科研辅助内容，不构成正式影像报告或诊断结论。最终判断须由具备资质的医师完成。"].join("\n");
    const link = document.createElement("a");
    const objectUrl = URL.createObjectURL(new Blob(["\ufeff", content], { type: "text/plain;charset=utf-8" }));
    link.href = objectUrl; link.download = `阅片搭子_${analysis.mode === "demo" ? "教学示例" : "辅助报告"}_${new Date().toISOString().slice(0, 10)}.txt`; link.click();
    setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
  }
  const canAnalyze = !busy && !statusLoading && !statusError && status.configured && Boolean(uploaded) && consent;
  const analyzeLabel = loading ? "正在生成结果…" : statusLoading ? "读取模型配置中" : statusError ? "请重试配置检查" : !status.configured ? "等待配置模型" : "开始判读";

  return (
    <div className="app-shell" ref={workbenchRoot}>
      <div className="ambient-field" aria-hidden="true"><span className="ambient-orb ambient-orb-a"/><span className="ambient-orb ambient-orb-b"/><span className="ambient-orb ambient-orb-c"/></div>
      <WorkbenchMotion rootRef={workbenchRoot} state={{ resultKey: analysis?.generatedAt ?? "", uploadedKey: uploaded?.data ?? "", loading, tab, helpOpen, zoomed }}/>
      <div className="main-shell" inert={helpOpen || zoomed}>
        <header className="topbar" data-entry="header">
          <Link className="brand" href="/" aria-label="阅片搭子首页"><span className="brand-mark" aria-hidden="true"><ScanLine size={24}/></span><strong>阅片搭子</strong></Link>
          <span className="product-context">胸部 X 光片</span>
          <div className="topbar-right"><span className="prototype-pill">教学科研原型</span><button className="guide-button" onClick={() => setHelpOpen(true)}><CircleHelp size={18}/>使用说明</button></div>
        </header>
        <main id="workspace" className="main-content">
          <div className="page-heading">
            <div className="heading-copy" data-entry="heading"><h1>影像工作台</h1><p className="heading-description">查看影像，整理所见，复核报告。</p></div>
            <button className="analyze-button heading-action" onClick={() => void analyze()} disabled={!canAnalyze}>
              {loading && <LoaderCircle size={17} className="spin"/>}
              <span>{analyzeLabel}</span><ArrowRight size={16}/>
            </button>
          </div>
          <p className="visually-hidden" role="status">{loading ? "正在生成判读结果。" : analysis ? "结果已生成，可查看判读结果、编辑报告草稿或继续追问。" : ""}</p>
          <div className="workspace-meta"><div className="workspace-status">
            <p className="mode-notice live-notice"><Info size={16}/><span>{statusLoading ? "正在读取模型配置，图片仅在本地预览。" : statusError ? "无法确认模型配置，暂不能提交。图片仅在本地预览。" : status.configured ? `提交后，授权脱敏资料将按模型分工发送至 ${recipients || "已配置的模型服务"}。` : "尚未配置模型，请联系管理员完成配置。图片不会发送。"}</span></p>
            <div className={`connection-status ${!statusLoading && !statusError && status.configured ? "configured" : ""}`}><span/>{statusLoading ? "读取模型配置中" : statusError ? "配置状态未知" : status.configured ? "模型已配置" : "模型未配置"}<button title="刷新模型配置状态" aria-label="刷新模型配置状态" onClick={() => void fetchStatus()} disabled={statusLoading || busy}><RotateCcw size={14}/></button></div>
          </div>
          <ModelWorkflow models={models} pipeline={status.pipeline ?? "single"} loading={statusLoading} failed={Boolean(statusError)} reason={status.reason}/>
          </div>
          {statusError && <div className="status-error" role="status">{statusError}<button onClick={() => void fetchStatus()}>重新检查</button></div>}
          <div className="workspace-grid">
            <section className="input-section" data-entry="input" aria-labelledby="input-heading">
              <div className="section-heading"><h2 id="input-heading">输入资料</h2><button className="input-jump" onClick={supplementInputs} disabled={busy}>临床信息<ChevronDown size={14}/></button></div>
              <div className="pane-scroll input-scroll" ref={inputScroll} tabIndex={0} role="region" aria-label="输入资料滚动区域">
              <div className="card image-card">
                <span className="upload-arrival-glow" aria-hidden="true"/>
                <div className="card-toolbar"><span><FileImage size={16}/>{uploaded ? "影像预览" : "影像上传"}</span><span className="image-type">胸部 X 光片</span></div>
                <div className={`image-stage ${dragOver ? "drag-over" : ""}`} onDragOver={(event) => { event.preventDefault(); if (!busy) setDragOver(true); }} onDragLeave={() => setDragOver(false)} onDrop={dropImage}>
                  {processing ? <div className="image-empty"><LoaderCircle size={36} className="spin"/><strong>正在本地处理图片</strong><p>移除文件元数据并调整尺寸</p></div> : uploaded ? <><img className="uploaded-image" data-upload-motion style={imageStyle} src={uploaded.data} alt="用户上传的脱敏胸部 X 光片，待人工核对"/><div className="image-overlay-label"><span/>本地预览</div><button className="zoom-button" onClick={() => setZoomed(true)} aria-label="放大影像"><ZoomIn size={17}/></button></> : <div className="image-empty"><span className="upload-icon"><ImagePlus size={31} strokeWidth={1.5}/></span><strong>拖入一张脱敏 X 光片</strong><p>或点击下方按钮选择图片</p><small>PNG / JPEG / WebP · 最大 8 MB</small></div>}
                </div>
                <div className="upload-footer"><input ref={uploadInput} type="file" accept="image/png,image/jpeg,image/webp" onChange={(event: ChangeEvent<HTMLInputElement>) => void upload(event.target.files?.[0])} className="visually-hidden" aria-label="上传脱敏 X 光片"/><button className="secondary-button upload-button" disabled={busy} onClick={() => uploadInput.current?.click()}><Upload size={14}/>{uploaded ? "更换图片" : "上传影像"}</button>{uploaded ? <span className="upload-meta" title={uploaded.name}>{uploaded.width} × {uploaded.height} · {bytes(uploaded.processedSize)}</span> : <span className="upload-meta">仅支持胸部普通 X 光片</span>}{uploaded && <button className="icon-button remove-image" aria-label="移除影像" title="移除影像" disabled={busy} onClick={() => { clearResult(); setUploaded(null); setConsent(false); }}><X size={15}/></button>}</div>
                {uploaded && <><div className="viewer-tools" aria-label="影像显示调整"><label>亮度<input aria-label="预览亮度" type="range" min="50" max="150" value={brightness} onChange={(event) => setBrightness(Number(event.target.value))}/><span>{brightness}%</span></label><label>对比度<input aria-label="预览对比度" type="range" min="50" max="150" value={contrast} onChange={(event) => setContrast(Number(event.target.value))}/><span>{contrast}%</span></label><button title="恢复默认显示" aria-label="恢复默认显示" onClick={() => { setBrightness(100); setContrast(100); }}><RotateCcw size={13}/></button><p>仅调整屏幕显示，不改变模型接收的图片。</p></div><p className="compression-note">图片已在浏览器重绘以移除文件元数据，并压缩为 JPEG（长边 ≤ 2000 px）。原图 {bytes(uploaded.originalSize)}。画面内姓名等文字仍需上传前自行遮除。</p></>}
              </div>
              <div className="card clinical-card" id="clinical-information">
                <div className="card-toolbar"><span><ClipboardCheck size={16}/>临床信息</span><span className="muted-small">按已知资料填写</span></div>
                <div className="clinical-fields"><div className="field-row"><label className="field-label">检查部位<div className="fixed-field"><Focus size={14}/>{bodyPart}</div></label><label className="field-label">投照体位<div className="select-wrap"><select value={projection} disabled={busy} onChange={(event) => editInput(setProjection, event.target.value)}><option value={projection}>{projection}</option>{["PA（后前位）", "AP（前后位）", "侧位", "体位不明"].filter((item) => item !== projection).map((item) => <option key={item}>{item}</option>)}</select><ChevronDown size={13}/></div></label></div>
                  <label className="field-label">临床背景<span className="field-hint">症状、病程与相关病史</span><textarea ref={clinicalInput} value={clinicalContext} disabled={busy} rows={3} maxLength={3000} onChange={(event) => editInput(setClinicalContext, event.target.value)} placeholder="例如：成人，咳嗽 3 天，伴发热。请勿填写姓名、住院号等个人信息。"/></label>
                  <label className="field-label">影像观察<span className="field-hint">医师已观察到的征象</span><textarea value={observations} disabled={busy} rows={4} maxLength={4000} onChange={(event) => editInput(setObservations, event.target.value)} placeholder="记录您已注意到的影像特征，例如位置、范围、密度变化与对称性。可留空，由模型尝试描述。"/></label>
                  <label className="field-label">重点复核问题<span className="optional">选填</span><input value={question} disabled={busy} maxLength={1000} onChange={(event) => editInput(setQuestion, event.target.value)} placeholder="例如：哪些影像细节需要进一步确认？"/></label>
                </div>
              </div>
              <div className="input-completeness"><div><ClipboardCheck size={14}/><strong>输入检查</strong><span>仅检查是否填写，不评价医学质量</span></div><ul>{completeness.map((item) => <li key={item.label} className={item.present ? "present" : "missing"}>{item.present ? <Check size={12}/> : <span className="presence-dot"/>}{item.label}<small>{item.present ? "已提供" : "未提供"}</small></li>)}</ul></div>
              <label className="consent-box"><input type="checkbox" checked={consent} onChange={(event) => setConsent(event.target.checked)}/><span>我确认仅使用获授权、已脱敏的教学影像，同意将资料按上述分工发送至 {recipients || "配置后显示的模型服务"} 处理，并由医师复核结果。</span></label>
              </div>
              <div className="input-action-bar">
              {error && <div role="alert" className="error-message"><Info size={17}/><span>{error}</span></div>}
              <button className="analyze-button" onClick={() => void analyze()} disabled={!canAnalyze}>{loading ? <LoaderCircle size={18} className="spin"/> : <ScanLine size={18}/>}<span>{analyzeLabel}</span>{!loading && <ArrowRight size={17}/>}</button>
              <p className="input-footnote"><LockKeyhole size={12}/>本站不持久保存病例；服务提供方按其政策处理输入。</p>
              </div>
            </section>

            <section className="result-section" data-entry="result" aria-labelledby="result-heading" aria-busy={loading}><div className="section-heading"><h2 ref={resultHeading} tabIndex={-1} id="result-heading">辅助判读</h2>{analysis ? <span className="result-ready"><Check size={12}/>已生成</span> : <span className="section-context">所见、复核与报告</span>}</div>
              <div className={`card result-card ${!analysis ? "result-empty" : ""}`}>
                {!analysis ? <div className="empty-result-content">
                  <span className="empty-result-symbol" aria-hidden="true">{loading ? <LoaderCircle size={25} className="spin"/> : <FileText size={25} strokeWidth={1.5}/>}</span>
                  <h3>{loading ? "正在生成判读结果" : "尚无判读结果"}</h3>
                  <p>{loading ? "正在处理当前资料，完成后将在此显示结果。" : !status.configured ? "配置模型后，上传获授权的脱敏影像并提交判读。" : "上传获授权的脱敏影像，确认授权后点击“开始判读”。"}</p>
                  {loading ? <div className="waiting-note"><div className="processing-track" aria-hidden="true"><span/></div><p>请保持页面打开。结果将包含影像所见、判断依据与需要人工核实的内容。</p></div> : <dl className="result-content-guide" aria-label="结果内容说明">
                    <div><dt>判读结果</dt><dd>查看主要观察与需要核实的问题。</dd></div>
                    <div><dt>报告草稿</dt><dd>编辑并复核草稿，导出完整记录。</dd></div>
                    <div><dt>追问讨论</dt><dd>围绕当前结果补充提问。</dd></div>
                  </dl>}
                </div> : <>
                  <div className="result-topline"><span className={`result-mode ${analysis.mode}`}><span/>{analysis.mode === "demo" ? "预设教学示例" : "实时模型输出"}</span><span>{analysis.mode === "demo" ? "未进行图像推理" : "待医师复核"}</span></div>
                  <div className="result-tabs" role="tablist" aria-label="辅助判读内容" onKeyDown={navigateResultTabs}>
                    <span className="tab-indicator" aria-hidden="true"/>
                    <button id="findings-tab" role="tab" tabIndex={tab === "findings" ? 0 : -1} aria-selected={tab === "findings"} aria-controls="findings-panel" className={tab === "findings" ? "selected" : ""} onClick={() => setTab("findings")}><Layers3 size={15}/>判读结果</button>
                    <button id="draft-tab" role="tab" tabIndex={tab === "draft" ? 0 : -1} aria-selected={tab === "draft"} aria-controls="draft-panel" className={tab === "draft" ? "selected" : ""} onClick={() => setTab("draft")}><FileText size={15}/>报告草稿</button>
                    <button id="chat-tab" role="tab" tabIndex={tab === "chat" ? 0 : -1} aria-selected={tab === "chat"} aria-controls="chat-panel" className={tab === "chat" ? "selected" : ""} onClick={() => setTab("chat")}><MessageSquare size={15}/>追问讨论</button>
                  </div>
                  {tab === "findings" && <div data-result-motion role="tabpanel" tabIndex={0} id="findings-panel" aria-labelledby="findings-tab" className="result-body">
                    <div className="summary-box"><span><FileText size={14}/>判读摘要</span><p>{analysis.report.summary}</p></div>
                    {reviewPriorities.length > 0 && <div className="review-box review-priorities"><h4><Focus size={16}/>需要优先核实的问题</h4><ul>{reviewPriorities.map((item, index) => <li key={index}>{item.topics.length > 0 && <strong className="review-priority-topic">{item.topics.join("；")}</strong>}<span>{item.text}</span></li>)}</ul></div>}
                    {analysis.collaboration && !analysis.collaboration.isDemo && analysis.collaboration.review.usesImage === false && <p className="review-input-note">复核仅核对文字，未再次读取影像。</p>}
                    <ReportSection title="影像质量与信息完整性"><ul className="plain-list">{analysis.report.quality.map((item, index) => <li key={index}>{item}</li>)}</ul></ReportSection>
                    <ReportSection title="主要影像观察"><div className="findings-list">{analysis.report.findings.map((finding, index) => <div className="finding-item" key={index}>
                      <span className="region-tag">{finding.region}</span><p>{finding.observation}</p>
                      {finding.uncertainty && <p className="finding-uncertainty"><strong>待核实：</strong>{finding.uncertainty}</p>}
                      <details className="finding-evidence"><summary className="result-details-summary">查看判断依据<ChevronDown size={14}/></summary><dl><dt>依据</dt><dd>{finding.basis}</dd></dl></details>
                    </div>)}</div></ReportSection>
                    {analysis.report.differentials.length > 0 && <ReportSection title="鉴别思路"><div className="differentials">{analysis.report.differentials.map((item, index) => <details key={index}><summary className="result-details-summary"><span>{String(index + 1).padStart(2, "0")}</span><strong>{item.name}</strong><ChevronDown size={14}/></summary><dl><dt>支持依据</dt><dd>{item.support}</dd><dt>反对或缺失依据</dt><dd>{item.against}</dd><dt>下一步核实</dt><dd>{item.nextCheck}</dd></dl></details>)}</div></ReportSection>}
                    {analysis.report.questions.length > 0 && <div className="missing-information"><div className="missing-heading"><CircleHelp size={16}/><h4>待补充的信息</h4><span>由使用者核实</span></div><p>请查阅原始资料后补充。不确定时保留未知，不要让模型代答。</p><ul>{analysis.report.questions.map((item, index) => <li key={index}><span>{String(index + 1).padStart(2, "0")}</span>{item}</li>)}</ul><button className="secondary-button" onClick={supplementInputs}><ClipboardCheck size={14}/>返回补充临床信息<ArrowRight size={13}/></button><small>修改输入后需重新运行，原结果与复核状态将清除。</small></div>}
                    <details className="limitations-details"><summary><Info size={14}/>局限与参考资料<ChevronDown size={14}/></summary><ul className="plain-list">{analysis.report.limitations.map((item, index) => <li key={index}>{item}</li>)}</ul><p className="reference-context">以下资料用于背景核查，不能单独证明本例影像结论。</p><div className="references">{analysis.report.references.filter((reference) => /^https?:\/\//i.test(reference.url)).map((reference, index) => <a key={index} href={reference.url} target="_blank" rel="noreferrer"><BookOpen size={14}/><span>{reference.title}<small>{reference.note}</small></span><ArrowRight size={13}/></a>)}</div></details>
                    <details className="technical-details">
                      <summary className="result-details-summary"><Info size={15}/><span>技术详情</span><ChevronDown size={14}/></summary>
                      <div className="technical-details-content">
                        <dl className="technical-metadata"><dt>输出模型</dt><dd>{analysis.model}</dd><dt>生成时间</dt><dd>{displayTime(analysis.generatedAt)}</dd></dl>
                        {analysis.report.priorityReview.length > 0 && <section className="technical-review"><h4>最终核实清单</h4><ul className="plain-list">{analysis.report.priorityReview.map((item, index) => <li key={index}>{item}</li>)}</ul></section>}
                        <section className="technical-steps"><h4><CheckCheck size={15}/>{analysis.steps.length} 个处理步骤已完成</h4><div className="execution-steps">{analysis.steps.map((step) => <div key={step.id}><span><Check size={12}/></span><p><strong>{step.title}</strong><small>{step.detail}</small></p></div>)}</div></section>
                        {analysis.collaboration && <CollaborationPanel trace={analysis.collaboration}/>}
                      </div>
                    </details>
                    <button className="secondary-button next-button" onClick={() => setTab("draft")}><FileText size={15}/>查看并编辑报告草稿<ArrowRight size={14}/></button>
                  </div>}
                  {tab === "draft" && <div data-result-motion role="tabpanel" tabIndex={0} id="draft-panel" aria-labelledby="draft-tab" className="result-body draft-body"><div className="draft-notice"><FileText size={18}/><div><strong>编辑与复核报告</strong><p>请对照原始影像修改草稿。修改后需重新勾选复核。</p></div></div><label className="draft-label" htmlFor="draft-editor">报告草稿<span>可直接编辑</span></label><textarea id="draft-editor" className="draft-editor" value={draft} onChange={(event) => { setDraft(event.target.value); setReviewed(false); }} rows={17}/><label className={`review-checkbox ${reviewed ? "is-reviewed" : ""}`}><input type="checkbox" checked={reviewed} onChange={(event) => setReviewed(event.target.checked)}/><span>我已对照原始资料复核本草稿，并理解其仅供教学科研使用，不代表正式医师签署。</span></label><button className="export-button" onClick={exportReport}><ArrowDownToLine size={17}/>导出完整记录<span>.TXT</span></button><p className="export-note">包含当前草稿、模型与初读复核记录（如有）、待核实事项、局限与参考资料及人工复核状态，不包含追问对话。</p></div>}
                  {tab === "chat" && <div data-result-motion role="tabpanel" tabIndex={0} id="chat-panel" aria-labelledby="chat-tab" className="result-body chat-body">
                    <div className="chat-thread-scroll" ref={chatScroll} tabIndex={0} role="region" aria-label="追问对话滚动区域">
                    <div className="chat-intro"><span><MessageSquare size={18}/></span><div><strong>围绕当前结果追问</strong><p>每轮回复会注明是否读取影像，内容需人工复核。</p></div></div>
                    <div className="suggestion-chips">{CHAT_SUGGESTIONS.map((item, index) => <button key={index} disabled={chatLoading} onClick={() => void sendChat(undefined, item)}>{item}<ArrowRight size={12}/></button>)}</div>
                    <div className="chat-messages" aria-live="polite">
                      {messages.length === 0 && <p className="chat-empty">选择一个问题，或输入需要核实的内容。</p>}
                      {messages.map((message, index) => <div key={index} className={`chat-message ${message.role}`}><span className="chat-avatar">{message.role === "assistant" ? <MessageSquare size={14}/> : "你"}</span><div>
                        <small>{message.role === "assistant" ? `阅片搭子 · ${message.usesImage === true ? "本轮读取影像" : message.usesImage === false ? "本轮仅处理文字" : "本轮影像读取状态未知"}` : "你的问题"}</small>
                        <p>{message.content}</p>
                        {message.role === "assistant" && message.model && <details className="chat-response-details"><summary className="result-details-summary">回复详情<ChevronDown size={13}/></summary><dl><dt>模型</dt><dd>{message.model}</dd></dl></details>}
                      </div></div>)}
                      {chatLoading && <div className="chat-wait"><LoaderCircle className="spin" size={15}/>正在生成回复…</div>}<div ref={chatBottom}/>
                    </div>
                    </div>
                    {chatError && <div role="alert" className="error-message"><Info size={16}/>{chatError}</div>}
                    <form className="chat-form" onSubmit={(event) => void sendChat(event)}><input aria-label="输入追问内容" value={chatInput} onChange={(event) => setChatInput(event.target.value)} maxLength={2000} disabled={chatLoading} placeholder="例如：这个判断还缺少哪些依据？"/><button type="submit" disabled={!chatInput.trim() || chatLoading} aria-label="发送追问"><Send size={17}/></button></form>
                  </div>}
                  <div className="result-footer"><ShieldCheck size={13}/><span>供医师复核 · 不作为独立诊断依据</span><span>{displayTime(analysis.generatedAt)}</span></div></>}
              </div>
              <div className="principle-note"><p>结果须由医师复核。本原型未经临床验证，不生成病灶标注或未经校准的置信度。</p></div>
            </section>
          </div>
          <footer className="page-footer"><span>仅供教学科研，不能用于临床诊断。</span><button onClick={() => setHelpOpen(true)}>使用范围与数据说明<ArrowRight size={12}/></button></footer>
        </main>
      </div>
      {helpOpen && <div className="modal-backdrop" onClick={(event) => { if (event.target === event.currentTarget) setHelpOpen(false); }}><section ref={helpModal} className="help-modal" role="dialog" aria-modal="true" aria-labelledby="help-title"><button className="modal-close icon-button" aria-label="关闭使用指南" onClick={() => setHelpOpen(false)}><X size={20}/></button><span className="modal-icon"><BookOpen size={25}/></span><h2 id="help-title">使用说明</h2><p className="modal-subtitle" data-help-motion>适用于胸部 X 光片的教学与科研。</p><ol className="help-steps" data-help-motion><li><strong>上传与判读</strong><p>上传获授权且已脱敏的胸部普通 X 光片，填写体位和临床信息，确认授权后提交。支持 PNG、JPEG、WebP，不支持 DICOM、CT 或 MRI。</p></li><li><strong>复核与导出</strong><p>对照原始资料核对影像所见、鉴别依据及缺失信息。修改草稿后需重新确认复核。导出文本保留模型信息和局限，不构成正式医疗报告。</p></li></ol><div className="help-privacy" data-help-motion><LockKeyhole size={17}/><p><strong>关于数据</strong>选择图片时，文件仅在浏览器内处理。提交实时请求后，资料按模型分工发送至 {recipients || "配置后显示的模型服务"}。初读模型接收影像和文字；复核模型接收的资料见“模型分工”。本站不持久保存病例，也不将病例写入浏览器本地存储。模型服务按各自政策处理请求。浏览器处理会移除文件元数据，画面内的个人信息仍须自行遮除。</p></div><p className="help-limit" data-help-motion>当前版本尚未进行临床验证，不能用于真实患者的诊断、分诊或治疗决策。其他 X 光部位暂未支持。</p><p className="font-attribution">中文字体：MiSans · 西文字体：IBM Plex Sans</p><button className="analyze-button" onClick={() => setHelpOpen(false)}>返回工作台<ArrowRight size={16}/></button></section></div>}
      {zoomed && uploaded && <div ref={imageModal} className="modal-backdrop image-modal" role="dialog" aria-modal="true" aria-label="放大影像预览" onClick={(event) => { if (event.target === event.currentTarget) setZoomed(false); }}><button className="modal-close icon-button" onClick={() => setZoomed(false)} aria-label="关闭放大预览"><X size={22}/></button><img style={imageStyle} src={uploaded.data} alt="放大的用户上传胸部 X 光片"/><span>仅调整显示亮度与对比度 · 不改变模型输入 · 请以原始医学影像为准</span></div>}
    </div>
  );
}

function ReportSection({ title, children }: { title: string; children: React.ReactNode }) {
  return <section className="report-section"><h4>{title}</h4>{children}</section>;
}

function ModelWorkflow({ models, pipeline, loading, failed, reason }: { models: ModelStatus[]; pipeline: "single" | "dual"; loading: boolean; failed: boolean; reason?: string }) {
  const vision = models.find((model) => model.role === "vision");
  const review = models.find((model) => model.role === "review");
  const cards = [
    { role: "vision", icon: ScanLine, title: "影像初读", model: vision, enabled: true, detail: "描述影像观察、质量限制与不确定性" },
    { role: "review", icon: Layers3, title: "结果复核", model: review, enabled: pipeline === "dual", detail: review?.imageInput ? "结合影像与初读，列出一致、分歧和未知" : "核对初读文字的依据、分歧和信息缺口" },
  ];
  return <details className="model-workflow" data-entry="workflow">
    <summary className="model-workflow-summary">
      <span>模型分工</span>
      <span className="workflow-summary-text">{pipeline === "dual" ? "影像初读 → 结果复核 → 医师确认" : "影像初读 → 医师确认"}</span>
      <span className="workflow-mode">{pipeline === "dual" ? "双模型流程" : "单模型模式"}</span>
      <ChevronDown size={15}/>
    </summary>
    <div className="workflow-popover" tabIndex={0} role="region" aria-label="模型分工详情"><div className="model-workflow-grid">
      {cards.map(({ role, icon: Icon, title, model, enabled, detail }) => <div key={role} className={`model-role-card ${!enabled ? "inactive" : ""}`}>
        <div className="model-role-title">
          <span className="model-role-icon"><Icon size={17}/></span><h3>{title}</h3>
          <span className={`model-config-pill ${!loading && !failed && enabled && model?.configured ? "ready" : ""}`}>{loading ? "读取中" : failed ? "状态未知" : !enabled ? "未启用" : model?.configured ? "已配置" : "待配置"}</span>
        </div>
        <p>{!enabled ? "本次不调用复核模型" : detail}</p>
        <div className="model-role-meta">{loading ? "正在读取配置" : failed ? "无法确认当前模型" : !enabled ? "需配置复核模型后启用" : <><span>{model?.provider || "服务待配置"}</span><span>{model?.model || "模型待配置"}</span></>}</div>
        {!loading && !failed && enabled && <span className="model-input-kind">接收：{role === "vision" || model?.imageInput ? "影像与文字" : "初读结果与临床文字，不接收影像"}</span>}
      </div>)}
      <div className="model-role-card human-role"><div className="model-role-title"><span className="model-role-icon"><ClipboardCheck size={17}/></span><h3>人工复核</h3></div><p>核对原始资料，处理分歧，编辑报告</p><div className="model-role-meta"><ShieldCheck size={11}/>最终判断由医师完成</div></div>
    </div>
    <div className="workflow-caption"><Info size={12}/><span>{loading ? "配置状态正在读取，尚未调用模型。" : failed ? "配置检查失败，请刷新后再提交。" : "“已配置”表示参数已填写；连接与输出质量仍需实际调用确认。"}</span></div>
    {!loading && !failed && reason && <p className="configuration-reason">{reason}</p>}
    </div>
  </details>;
}

function CollaborationPanel({ trace }: { trace: NonNullable<Analysis["collaboration"]> }) {
  return <div className="collaboration-panel"><div className="collaboration-notice"><Info size={15}/><p>{trace.isDemo ? "以下初读与复核记录均为预设文本，未调用模型或分析影像。" : "保留两阶段输出供逐项核查。模型之间意见一致并不等于事实已证实，分歧也不能通过简单投票解决。"}</p></div><div className="collaboration-stage"><div className="collaboration-stage-heading"><span>01</span><div><h3>初读记录</h3><p>{trace.initial.model}</p></div><span className="input-kind-tag">{trace.isDemo ? "预设文本" : trace.initial.usesImage === false ? "仅文字" : "影像与文字"}</span></div><p className="initial-summary">{trace.initial.summary}</p><details className="collaboration-details"><summary>查看初读观察与质量限制<ChevronDown size={13}/></summary><ul className="plain-list">{trace.initial.quality.map((item, index) => <li key={index}>{item}</li>)}</ul><div className="findings-list">{trace.initial.findings.map((item, index) => <div className="finding-item" key={index}><span className="region-tag">{item.region}</span><p>{item.observation}</p><dl><dt>依据</dt><dd>{item.basis}</dd><dt>待核实</dt><dd>{item.uncertainty}</dd></dl></div>)}</div><div className="initial-limitations"><strong>初读局限</strong><ul className="plain-list">{trace.initial.limitations.map((item, index) => <li key={index}>{item}</li>)}</ul></div></details></div><div className="collaboration-stage"><div className="collaboration-stage-heading"><span>02</span><div><h3>复核记录</h3><p>{trace.review.model}</p></div><span className="input-kind-tag">{trace.isDemo ? "预设文本" : trace.review.usesImage ? "影像与文字" : "仅文本复核"}</span></div>{!trace.isDemo && !trace.review.usesImage && <p className="text-review-note">复核模型未读取影像，只核对初读文字与临床资料，不能视为第二次独立读片。</p>}<div className="agreement-block"><h4><CheckCheck size={15}/>一致意见<span>仍需核实</span></h4>{trace.review.agreements.length ? <ul className="plain-list">{trace.review.agreements.map((item, index) => <li key={index}>{item}</li>)}</ul> : <p className="trace-empty">本次未列出明确一致意见。</p>}</div><div className="disagreement-block"><h4><Focus size={15}/>需处理的分歧<span>{trace.review.disagreements.length} 项</span></h4>{trace.review.disagreements.length ? <div className="disagreement-list">{trace.review.disagreements.map((item, index) => <article key={index} className="disagreement-item"><h5>{item.topic}</h5><dl><dt>初读</dt><dd>{item.initial}</dd><dt>复核</dt><dd>{item.review}</dd></dl><p><ClipboardCheck size={13}/><span><strong>人工核实</strong>{item.action}</span></p></article>)}</div> : <p className="trace-empty">未列出分歧，不代表两阶段结论已被证实。</p>}</div><div className="unresolved-block"><h4><CircleHelp size={15}/>仍无法确定</h4>{trace.review.unresolved.length ? <ul className="plain-list">{trace.review.unresolved.map((item, index) => <li key={index}>{item}</li>)}</ul> : <p className="trace-empty">本次未单列待确认事项，仍需核对影像质量与缺失信息。</p>}</div></div><div className="trace-boundary"><ShieldCheck size={15}/><p>查看“判读结果”中的信息缺口和参考资料，再对照原始影像完成报告复核。外部参考资料不构成本例诊断证据。</p></div></div>;
}
