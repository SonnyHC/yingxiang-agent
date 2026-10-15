"use client";
/* eslint-disable @next/next/no-img-element -- Private, browser-generated data URLs must stay out of image optimization services. */

import { useEffect, useRef, useState, type ChangeEvent, type DragEvent } from "react";
import Link from "next/link";
import {
  Activity, ArrowDownToLine, ArrowRight, BookOpen, Check, CheckCheck,
  ChevronDown, ChevronRight, CircleHelp, ClipboardCheck, FileCheck2,
  FileImage, FileText, Focus, ImagePlus, Info, Layers3, LoaderCircle,
  LockKeyhole, MessageSquare, RotateCcw, ScanLine, Send, ShieldCheck,
  Sparkles, Upload, X, ZoomIn,
} from "lucide-react";
import { CASES } from "@/lib/cases";

type Mode = "demo" | "live";
type ResultTab = "findings" | "draft" | "chat";
type Status = { configured: boolean; model: string; provider: string; requiresAccessCode: boolean; reason?: string };
type Message = { role: "user" | "assistant"; content: string };
type Analysis = {
  mode: Mode; model: string; generatedAt: string;
  steps: { id: string; title: string; status: "done"; detail: string }[];
  report: {
    summary: string; quality: string[];
    findings: { region: string; observation: string; basis: string; uncertainty: string }[];
    differentials: { name: string; support: string; against: string; nextCheck: string }[];
    priorityReview: string[]; questions: string[]; limitations: string[]; draft: string;
    references: { title: string; url: string; note: string }[];
  };
};
type UploadedImage = { data: string; name: string; width: number; height: number; originalSize: number; processedSize: number };
const EMPTY_STATUS: Status = { configured: false, model: "", provider: "DeepSeek", requiresAccessCode: false };

function bytes(value: number) { return value >= 1048576 ? `${(value / 1048576).toFixed(1)} MB` : `${Math.round(value / 1024)} KB`; }
function displayTime(value: string) { const d = new Date(value); return Number.isNaN(d.getTime()) ? value : d.toLocaleString("zh-CN", { hour12: false }); }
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
  const initialCase = CASES[0];
  const [mode, setMode] = useState<Mode>("demo");
  const [caseId, setCaseId] = useState(initialCase.id);
  const [clinicalContext, setClinicalContext] = useState(initialCase.clinicalContext);
  const [observations, setObservations] = useState(initialCase.observations);
  const [projection, setProjection] = useState(initialCase.projection);
  const [bodyPart, setBodyPart] = useState(initialCase.bodyPart);
  const [question, setQuestion] = useState("");
  const [uploaded, setUploaded] = useState<UploadedImage | null>(null);
  const [status, setStatus] = useState<Status>(EMPTY_STATUS);
  const [statusLoading, setStatusLoading] = useState(true);
  const [statusError, setStatusError] = useState("");
  const [consent, setConsent] = useState(false);
  const [accessCode, setAccessCode] = useState("");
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
  const uploadInput = useRef<HTMLInputElement>(null);
  const requestVersion = useRef(0);
  const activeController = useRef<AbortController | null>(null);
  const chatBottom = useRef<HTMLDivElement>(null);
  const helpModal = useRef<HTMLElement>(null);
  const imageModal = useRef<HTMLDivElement>(null);
  const selectedCase = CASES.find((item) => item.id === caseId) ?? initialCase;
  const busy = loading || chatLoading || processing;

  async function fetchStatus() {
    setStatusLoading(true); setStatusError("");
    try {
      const response = await fetch("/api/status", { cache: "no-store" });
      if (!response.ok) throw new Error("暂时无法读取模型状态");
      setStatus(await response.json());
    } catch { setStatus(EMPTY_STATUS); setStatusError("连接状态读取失败，可重试。"); }
    finally { setStatusLoading(false); }
  }
  useEffect(() => {
    let cancelled = false;
    fetch("/api/status", { cache: "no-store" }).then(async (response) => {
      if (!response.ok) throw new Error("无法读取模型状态");
      const data = await response.json() as Status;
      if (!cancelled) setStatus(data);
    }).catch(() => { if (!cancelled) setStatusError("连接状态读取失败，可重试。"); }).finally(() => { if (!cancelled) setStatusLoading(false); });
    return () => { cancelled = true; activeController.current?.abort(); };
  }, []);
  useEffect(() => { if (tab === "chat") chatBottom.current?.scrollIntoView({ behavior: "smooth", block: "nearest" }); }, [messages, tab]);
  useEffect(() => {
    if (!helpOpen && !zoomed) return;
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
    return () => { document.removeEventListener("keydown", onKey); previousFocus?.focus(); };
  }, [helpOpen, zoomed]);

  function clearResult() {
    requestVersion.current += 1;
    activeController.current?.abort();
    setAnalysis(null); setDraft(""); setReviewed(false); setError("");
    setMessages([]); setChatInput(""); setChatError(""); setLoading(false); setChatLoading(false); setTab("findings");
  }
  function changeMode(next: Mode) {
    if (next === mode) return;
    clearResult(); setMode(next); setConsent(false); setUploaded(null); setQuestion("");
    if (next === "demo") {
      setClinicalContext(selectedCase.clinicalContext); setObservations(selectedCase.observations); setProjection(selectedCase.projection); setBodyPart(selectedCase.bodyPart);
    } else { setClinicalContext(""); setObservations(""); setProjection("PA（后前位）"); setBodyPart("胸部"); }
  }
  function loadCase(id: string) {
    const item = CASES.find((entry) => entry.id === id);
    if (!item) return;
    clearResult(); setCaseId(id); setMode("demo"); setUploaded(null); setConsent(false); setQuestion("");
    setClinicalContext(item.clinicalContext); setObservations(item.observations); setProjection(item.projection); setBodyPart(item.bodyPart);
  }
  async function upload(file?: File) {
    if (!file) return;
    clearResult(); setProcessing(true); setConsent(false);
    try {
      const prepared = await prepareImage(file);
      if (mode === "demo") { setClinicalContext(""); setObservations(""); setQuestion(""); setProjection("PA（后前位）"); setBodyPart("胸部"); }
      setUploaded(prepared); setMode("live");
    } catch (err) { setError(err instanceof Error ? err.message : "图片处理失败，请重试。"); }
    finally { setProcessing(false); if (uploadInput.current) uploadInput.current.value = ""; }
  }
  function dropImage(event: DragEvent<HTMLDivElement>) { event.preventDefault(); setDragOver(false); if (!busy) void upload(event.dataTransfer.files[0]); }
  function editInput(setter: (value: string) => void, value: string) { clearResult(); setter(value); }
  function payload() {
    return { mode, caseId: mode === "demo" ? caseId : undefined, imageData: mode === "live" ? uploaded?.data : undefined, clinicalContext, observations, bodyPart, projection, question, consent: mode === "demo" || consent, accessCode: mode === "live" ? accessCode : undefined };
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
      const reportContext = JSON.stringify({ label: "当前分析及用户编辑草稿，均为待人工复核上下文", summary: analysis.report.summary, findings: analysis.report.findings, differentials: analysis.report.differentials, draft }).slice(0, 20000);
      const response = await fetch("/api/chat", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...payload(), messages: next, reportContext }), signal: controller.signal });
      const data = await response.json() as { reply: string; error?: string };
      if (!response.ok) throw new Error(data.error || "追问未完成，请重试。");
      if (requestVersion.current !== version) return;
      setMessages([...next, { role: "assistant", content: data.reply }]);
    } catch (err) {
      if (controller.signal.aborted) return;
      setChatError(err instanceof Error ? err.message : "追问未完成，请稍后重试。"); setChatInput(content);
    } finally { if (requestVersion.current === version) setChatLoading(false); }
  }
  function exportReport() {
    if (!analysis) return;
    const { report } = analysis;
    const content = ["面向影像医师的 AI Agent 辅助判读系统", "阅片搭子 · 教学科研原型", "", `运行模式：${analysis.mode === "demo" ? "预设文本示例，未进行图像推理" : "实时模型辅助分析"}`, `模型：${analysis.model}`, `生成时间：${displayTime(analysis.generatedAt)}`, `部位与体位：${bodyPart} / ${projection}`, `人工复核状态：${reviewed ? "用户已勾选人工复核（不代表医师签署）" : "尚未人工复核"}`, "", "【报告草稿】", draft, "", "【优先复核】", ...report.priorityReview.map((item) => `· ${item}`), "", "【局限与不确定性】", ...report.limitations.map((item) => `· ${item}`), "", "【参考资料】", ...report.references.map((item) => `${item.title}\n${item.url}\n${item.note}`), "", "本文件为教学科研辅助内容，不构成正式影像报告或诊断结论。最终判断须由具备资质的医师完成。"].join("\n");
    const link = document.createElement("a");
    const objectUrl = URL.createObjectURL(new Blob(["\ufeff", content], { type: "text/plain;charset=utf-8" }));
    link.href = objectUrl; link.download = `阅片搭子_${analysis.mode === "demo" ? "教学示例" : "辅助报告"}_${new Date().toISOString().slice(0, 10)}.txt`; link.click();
    setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
  }
  const canAnalyze = !busy && (mode === "demo" || (status.configured && Boolean(uploaded) && consent && (!status.requiresAccessCode || Boolean(accessCode.trim()))));

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <Link className="brand" href="/" aria-label="阅片搭子首页"><span className="brand-symbol"><ScanLine size={25}/><span/></span><span><strong>阅片搭子</strong><small>RADIOLOGY COPILOT</small></span></Link>
        <div className="sidebar-separator"/>
        <div className="sidebar-label">工作空间</div>
        <button className="nav-item active" onClick={() => document.getElementById("workspace")?.scrollIntoView({ behavior: "smooth" })}><Layers3 size={18}/><span>辅助判读工作台</span><span className="nav-dot"/></button>
        <button className="nav-item" onClick={() => setHelpOpen(true)}><BookOpen size={18}/><span>使用指南</span><ChevronRight size={14}/></button>
        <div className="sidebar-label case-label">教学案例<span>TEXT DEMO</span></div>
        <div className="case-list">
          {CASES.map((item, index) => <button key={item.id} onClick={() => loadCase(item.id)} disabled={processing} className={`case-card ${mode === "demo" && item.id === caseId ? "selected" : ""}`}><div className="case-top"><span className="case-number">CASE {String(index + 1).padStart(2, "0")}</span><span className="case-tag">{item.tag}</span></div><span className="case-title">{item.title}<ChevronRight size={14}/></span><span className="case-description">{item.description}</span></button>)}
        </div>
        <div className="sidebar-note"><div className="note-icon"><ShieldCheck size={20}/></div><strong>协助判断，保留审慎</strong><p>每一份辅助建议，都需要<br/>医师结合原始影像复核。</p><span>仅供教学与科研探索</span></div>
        <div className="sidebar-footer"><span className="small-logo"><Activity size={14}/></span><span>竞赛原型</span><span>v0.1</span></div>
      </aside>

      <div className="main-shell">
        <header className="topbar"><div className="breadcrumb"><span>工作空间</span><ChevronRight size={13}/><strong>胸部 X 光片</strong></div><div className="topbar-right"><span className="prototype-pill"><span/>教学科研原型</span><button className="icon-button" title="使用说明" aria-label="打开使用说明" onClick={() => setHelpOpen(true)}><CircleHelp size={19}/></button></div></header>
        <main id="workspace" className="main-content">
          <div className="page-heading"><div><div className="eyebrow">YOUR SECOND PAIR OF EYES</div><h1>面向影像医师的 AI Agent 辅助判读系统</h1><p>梳理影像线索，辅助临床思考。最终判断，始终由医师完成。</p></div><span className="heading-icon"><ScanLine size={32}/></span></div>
          <div className="mode-bar"><div className="mode-switch" role="group" aria-label="运行模式"><button disabled={processing} className={mode === "demo" ? "chosen" : ""} onClick={() => changeMode("demo")}><BookOpen size={15}/>教学演示</button><button disabled={processing} className={mode === "live" ? "chosen" : ""} onClick={() => changeMode("live")}><Sparkles size={15}/>实时辅助</button></div><div className={`connection-status ${status.configured ? "connected" : ""}`}><span/>{statusLoading ? "检查模型连接中" : status.configured ? `${status.provider} 已连接` : "等待配置模型"}<button title="刷新模型连接状态" aria-label="刷新模型连接状态" onClick={() => void fetchStatus()} disabled={statusLoading}><RotateCcw size={13}/></button></div></div>
          <div className={`mode-notice ${mode === "live" ? "live-notice" : ""}`}><Info size={16}/><span>{mode === "demo" ? "当前为预设文本示例，未进行图像推理。可完整体验线索梳理、报告编辑与追问流程。" : status.configured ? "实时模式将授权脱敏影像与输入文字发送至 DeepSeek。请核对影像质量，并逐项复核结果。" : "实时模型尚未配置。图片仅在本地预览，不会发送；教学演示可直接体验。"}</span></div>
          {statusError && <div className="status-error" role="status">{statusError}<button onClick={() => void fetchStatus()}>重新检查</button></div>}
          <div className="workspace-grid">
            <section className="input-section" aria-labelledby="input-heading">
              <div className="section-heading"><span className="step-number">01</span><h2 id="input-heading">影像与临床信息</h2><span className="subtle-label">INPUT</span></div>
              <div className="card image-card">
                <div className="card-toolbar"><span><FileImage size={16}/>{uploaded ? "影像预览" : mode === "demo" ? "教学案例" : "影像上传"}</span><span className="image-type">CHEST X-RAY</span></div>
                <div className={`image-stage ${dragOver ? "drag-over" : ""}`} onDragOver={(event) => { event.preventDefault(); if (!busy) setDragOver(true); }} onDragLeave={() => setDragOver(false)} onDrop={dropImage}>
                  <div className="image-corner corner-tl"/><div className="image-corner corner-tr"/><div className="image-corner corner-bl"/><div className="image-corner corner-br"/>
                  {processing ? <div className="image-empty"><LoaderCircle size={36} className="spin"/><strong>正在本地处理图片</strong><p>移除文件元数据并调整尺寸</p></div> : uploaded ? <><img className="uploaded-image" src={uploaded.data} alt="用户上传的脱敏胸部 X 光片，待人工核对"/><div className="image-overlay-label"><span/>本地预览</div><button className="zoom-button" onClick={() => setZoomed(true)} aria-label="放大影像"><ZoomIn size={17}/></button></> : mode === "demo" ? <div className="demo-preview"><div className="demo-paper-icon"><FileText size={34} strokeWidth={1.4}/><span><BookOpen size={12}/></span></div><span className="demo-overline">教学案例 · 文本演示</span><h3>{selectedCase.title}</h3><p>基于预设影像观察进行流程演示<br/>此案例不包含影像，不执行图像推理</p><span className="demo-label"><Layers3 size={12}/>结构化教学示例</span></div> : <div className="image-empty"><span className="upload-icon"><ImagePlus size={31} strokeWidth={1.5}/></span><strong>拖入一张脱敏 X 光片</strong><p>或点击下方按钮选择图片</p><small>PNG / JPEG / WebP · 最大 8 MB</small></div>}
                </div>
                <div className="upload-footer"><input ref={uploadInput} type="file" accept="image/png,image/jpeg,image/webp" onChange={(event: ChangeEvent<HTMLInputElement>) => void upload(event.target.files?.[0])} className="visually-hidden" aria-label="上传脱敏 X 光片"/><button className="secondary-button upload-button" disabled={busy} onClick={() => uploadInput.current?.click()}><Upload size={14}/>{uploaded ? "更换图片" : "上传自己的影像"}</button>{uploaded ? <span className="upload-meta" title={uploaded.name}>{uploaded.width} × {uploaded.height} · {bytes(uploaded.processedSize)}</span> : <span className="upload-meta">仅支持胸部普通 X 光片</span>}{uploaded && <button className="icon-button remove-image" aria-label="移除影像" title="移除影像" disabled={busy} onClick={() => { clearResult(); setUploaded(null); setConsent(false); }}><X size={15}/></button>}</div>
                {uploaded && <p className="compression-note">图片已在浏览器重绘以移除文件元数据，并压缩为 JPEG（长边 ≤ 2000 px）。原图 {bytes(uploaded.originalSize)}。画面内姓名等文字仍需上传前自行遮除。</p>}
              </div>
              <div className="card clinical-card">
                <div className="card-toolbar"><span><ClipboardCheck size={16}/>补充临床信息</span><span className="muted-small">{mode === "demo" ? "预设内容" : "越具体，越便于复核"}</span></div>
                <div className="clinical-fields"><div className="field-row"><label className="field-label">检查部位<div className="fixed-field"><Focus size={14}/>{bodyPart}</div></label><label className="field-label">投照体位<div className="select-wrap"><select value={projection} disabled={mode === "demo" || busy} onChange={(event) => editInput(setProjection, event.target.value)}><option value={projection}>{projection}</option>{["PA（后前位）", "AP（前后位）", "侧位", "体位不明"].filter((item) => item !== projection).map((item) => <option key={item}>{item}</option>)}</select><ChevronDown size={13}/></div></label></div>
                  <label className="field-label">临床背景<span className="field-hint">症状、病程与相关病史</span><textarea value={clinicalContext} readOnly={mode === "demo"} disabled={busy} rows={3} maxLength={3000} onChange={(event) => editInput(setClinicalContext, event.target.value)} placeholder="例如：成人，咳嗽 3 天，伴发热。请勿填写姓名、住院号等个人信息。"/></label>
                  <label className="field-label">影像观察<span className="field-hint">医师已观察到的征象</span><textarea value={observations} readOnly={mode === "demo"} disabled={busy} rows={4} maxLength={5000} onChange={(event) => editInput(setObservations, event.target.value)} placeholder="记录您已注意到的影像特征，例如位置、范围、密度变化与对称性。可留空，由模型尝试描述。"/></label>
                  <label className="field-label">重点复核问题<span className="optional">选填</span><input value={question} disabled={busy || mode === "demo"} maxLength={1000} onChange={(event) => editInput(setQuestion, event.target.value)} placeholder={mode === "demo" ? "示例生成后可在追问中探索" : "例如：哪些影像细节需要进一步确认？"}/></label>
                  {mode === "live" && status.requiresAccessCode && <label className="field-label">体验访问口令<LockKeyhole size={13}/><input type="password" autoComplete="off" value={accessCode} onChange={(event) => setAccessCode(event.target.value)} placeholder="输入主办方或团队提供的体验口令"/></label>}
                </div>
              </div>
              {mode === "live" && <label className="consent-box"><input type="checkbox" checked={consent} onChange={(event) => setConsent(event.target.checked)}/><span>我确认仅使用获授权、已脱敏的教学影像，同意将影像与文字发送至 DeepSeek 处理，并由医师复核结果。</span></label>}
              {error && <div role="alert" className="error-message"><Info size={17}/><span>{error}</span></div>}
              <button className="analyze-button" onClick={() => void analyze()} disabled={!canAnalyze}>{loading ? <LoaderCircle size={18} className="spin"/> : <Sparkles size={18}/>}<span>{loading ? "正在梳理影像线索…" : mode === "demo" ? "运行教学示例" : !status.configured ? "等待配置模型" : "开始辅助判读"}</span>{!loading && <ArrowRight size={17}/>}</button>
              <p className="input-footnote"><LockKeyhole size={12}/>{mode === "demo" ? "无需登录 · 不上传真实影像 · 可直接体验" : "本站不持久保存病例；服务提供方按其政策处理输入。"}</p>
            </section>

            <section className="result-section" aria-labelledby="result-heading" aria-busy={loading}><div className="section-heading"><span className="step-number">02</span><h2 id="result-heading">辅助判读</h2><span className="subtle-label">ASSISTANT</span>{analysis && <span className="result-ready"><Check size={12}/>已生成</span>}</div>
              <div className={`card result-card ${!analysis ? "result-empty" : ""}`}>
                {!analysis ? <div className="empty-result-content"><div className={`assistant-orbit ${loading ? "working" : ""}`}><span className="orbit-ring"/><span className="orbit-dot"/><div><Sparkles size={30} strokeWidth={1.5}/></div></div><span className="assistant-kicker">YOUR RADIOLOGY COPILOT</span><h3>{loading ? "正在组织可复核的辅助建议" : "多一个视角，少一处遗漏"}</h3><p>{loading ? "正在处理当前输入，完成后将在这里展示结果。" : "选择教学案例，或上传授权脱敏影像，\n一起梳理从观察到判断的思路。"}</p><div className="workflow-preview">{[{ icon: ScanLine, title: "输入与质量检查", detail: "明确体位、信息缺口与质量限制" }, { icon: Layers3, title: "影像线索与鉴别思路", detail: "将观察、依据和不确定性分别呈现" }, { icon: FileCheck2, title: "报告草稿与人工复核", detail: "编辑建议文本，核对后导出记录" }].map(({ icon: Icon, title, detail }, index) => <div key={title} className="workflow-item"><span className="workflow-icon"><Icon size={19} strokeWidth={1.6}/></span><div><strong>{title}</strong><span>{detail}</span></div><span className="workflow-index">0{index + 1}</span></div>)}</div><div className="empty-result-note"><ShieldCheck size={15}/><span>{mode === "demo" ? "教学模式展示预设内容，不调用模型" : "AI 可能误判或遗漏，不能替代医师诊断"}</span></div></div> : <><div className="result-topline"><span className={`result-mode ${analysis.mode}`}><span/>{analysis.mode === "demo" ? "预设教学示例" : "实时模型输出"}</span><span>{analysis.mode === "demo" ? "未进行图像推理" : analysis.model}</span></div><div className="result-tabs" role="tablist" aria-label="辅助判读内容"><button id="findings-tab" role="tab" aria-selected={tab === "findings"} aria-controls="findings-panel" className={tab === "findings" ? "selected" : ""} onClick={() => setTab("findings")}><Layers3 size={15}/>判读结果</button><button id="draft-tab" role="tab" aria-selected={tab === "draft"} aria-controls="draft-panel" className={tab === "draft" ? "selected" : ""} onClick={() => setTab("draft")}><FileText size={15}/>报告草稿</button><button id="chat-tab" role="tab" aria-selected={tab === "chat"} aria-controls="chat-panel" className={tab === "chat" ? "selected" : ""} onClick={() => setTab("chat")}><MessageSquare size={15}/>追问讨论</button></div>
                  {tab === "findings" && <div role="tabpanel" id="findings-panel" aria-labelledby="findings-tab" className="result-body"><div className="summary-box"><span><Sparkles size={14}/>辅助总结</span><p>{analysis.report.summary}</p></div><details className="execution-details"><summary><CheckCheck size={15}/>{analysis.steps.length} 个处理步骤已完成<ChevronDown size={14}/></summary><div className="execution-steps">{analysis.steps.map((step) => <div key={step.id}><span><Check size={12}/></span><p><strong>{step.title}</strong><small>{step.detail}</small></p></div>)}</div></details>
                    <ReportSection number="01" title="影像质量与信息完整性"><ul className="plain-list">{analysis.report.quality.map((item, index) => <li key={index}>{item}</li>)}</ul></ReportSection>
                    <ReportSection number="02" title="主要影像观察"><div className="findings-list">{analysis.report.findings.map((finding, index) => <div className="finding-item" key={index}><span className="region-tag">{finding.region}</span><p>{finding.observation}</p><dl><dt>依据</dt><dd>{finding.basis}</dd><dt>待核实</dt><dd>{finding.uncertainty}</dd></dl></div>)}</div></ReportSection>
                    <ReportSection number="03" title="鉴别思路"><div className="differentials">{analysis.report.differentials.map((item, index) => <details key={index} open={index === 0}><summary><span>{String(index + 1).padStart(2, "0")}</span><strong>{item.name}</strong><ChevronDown size={14}/></summary><dl><dt>支持依据</dt><dd>{item.support}</dd><dt>反对或缺失依据</dt><dd>{item.against}</dd><dt>下一步核实</dt><dd>{item.nextCheck}</dd></dl></details>)}</div></ReportSection>
                    <div className="review-box"><h4><Focus size={16}/>请优先人工复核</h4><ul>{analysis.report.priorityReview.map((item, index) => <li key={index}>{item}</li>)}</ul></div>
                    <details className="limitations-details"><summary><Info size={14}/>局限与参考资料<ChevronDown size={14}/></summary><ul className="plain-list">{analysis.report.limitations.map((item, index) => <li key={index}>{item}</li>)}</ul><div className="references">{analysis.report.references.filter((reference) => /^https?:\/\//i.test(reference.url)).map((reference, index) => <a key={index} href={reference.url} target="_blank" rel="noreferrer"><BookOpen size={14}/><span>{reference.title}<small>{reference.note}</small></span><ArrowRight size={13}/></a>)}</div></details>
                    <button className="secondary-button next-button" onClick={() => setTab("draft")}><FileText size={15}/>查看并编辑报告草稿<ArrowRight size={14}/></button>
                  </div>}
                  {tab === "draft" && <div role="tabpanel" id="draft-panel" aria-labelledby="draft-tab" className="result-body draft-body"><div className="draft-notice"><FileText size={18}/><div><strong>从辅助建议，到你的报告</strong><p>请对照原始影像修改草稿。编辑会撤回已勾选的复核状态。</p></div></div><label className="draft-label" htmlFor="draft-editor">报告草稿<span>可直接编辑</span></label><textarea id="draft-editor" className="draft-editor" value={draft} onChange={(event) => { setDraft(event.target.value); setReviewed(false); }} rows={17}/><label className={`review-checkbox ${reviewed ? "is-reviewed" : ""}`}><input type="checkbox" checked={reviewed} onChange={(event) => setReviewed(event.target.checked)}/><span>我已对照原始资料复核本草稿，并理解其仅供教学科研使用，不代表正式医师签署。</span></label><button className="export-button" onClick={exportReport}><ArrowDownToLine size={17}/>导出报告文本<span>.TXT</span></button><p className="export-note">导出文件包含运行模式、模型、时间、局限与人工复核状态。</p></div>}
                  {tab === "chat" && <div role="tabpanel" id="chat-panel" aria-labelledby="chat-tab" className="result-body chat-body"><div className="chat-intro"><span><MessageSquare size={18}/></span><div><strong>把不确定的地方，再问清楚</strong><p>{mode === "demo" ? "教学追问为预设回复，用于展示交互流程。" : "围绕当前影像和观察继续讨论，模型回答仍需复核。"}</p></div></div><div className="suggestion-chips">{analysis.report.questions.slice(0, 3).map((item, index) => <button key={index} disabled={chatLoading} onClick={() => void sendChat(undefined, item)}>{item}<ArrowRight size={12}/></button>)}</div><div className="chat-messages" aria-live="polite">{messages.length === 0 && <p className="chat-empty">从上方建议问题开始，或输入你的复核问题。</p>}{messages.map((message, index) => <div key={index} className={`chat-message ${message.role}`}><span className="chat-avatar">{message.role === "assistant" ? <Sparkles size={14}/> : "你"}</span><div><small>{message.role === "assistant" ? "阅片搭子" : "你的问题"}</small><p>{message.content}</p></div></div>)}{chatLoading && <div className="chat-wait"><LoaderCircle className="spin" size={15}/>正在梳理回答…</div>}<div ref={chatBottom}/></div>{chatError && <div role="alert" className="error-message"><Info size={16}/>{chatError}</div>}<form className="chat-form" onSubmit={(event) => void sendChat(event)}><input aria-label="输入追问内容" value={chatInput} onChange={(event) => setChatInput(event.target.value)} maxLength={2000} disabled={chatLoading} placeholder="例如：这个判断还缺少哪些依据？"/><button type="submit" disabled={!chatInput.trim() || chatLoading} aria-label="发送追问"><Send size={17}/></button></form></div>}
                  <div className="result-footer"><ShieldCheck size={13}/><span>供医师复核 · 不作为独立诊断依据</span><span>{displayTime(analysis.generatedAt)}</span></div></>}
              </div>
              <div className="principle-note"><span className="principle-icon"><ShieldCheck size={20}/></span><div><strong>把依据说清楚，把决定留给医生。</strong><p>不生成虚构病灶标注、不提供未经校准的置信度。当前原型尚未经过临床验证。</p></div></div>
            </section>
          </div>
          <footer className="page-footer"><span>阅片搭子<span className="footer-dot">·</span>让人机协作，从可复核开始</span><button onClick={() => setHelpOpen(true)}>使用范围与数据说明<ArrowRight size={12}/></button></footer>
        </main>
      </div>
      {helpOpen && <div className="modal-backdrop" onClick={(event) => { if (event.target === event.currentTarget) setHelpOpen(false); }}><section ref={helpModal} className="help-modal" role="dialog" aria-modal="true" aria-labelledby="help-title"><button className="modal-close icon-button" aria-label="关闭使用指南" onClick={() => setHelpOpen(false)}><X size={20}/></button><span className="modal-icon"><BookOpen size={25}/></span><h2 id="help-title">开始使用阅片搭子</h2><p className="modal-subtitle">一个面向胸部 X 光片的教学科研原型。</p><ol className="help-steps"><li><strong>先体验教学案例</strong><p>从左侧选择案例并运行。所有结果来自预设文本，不代表系统分析过影像。你可以编辑报告、导出文本并体验预设追问。</p></li><li><strong>连接模型后进行实时辅助</strong><p>上传获授权且已脱敏的胸部普通 X 光片，补充体位与临床信息，确认授权后开始。支持 PNG、JPEG、WebP，不支持 DICOM、CT 或 MRI。</p></li><li><strong>核对依据，编辑并复核</strong><p>逐项核对观察、鉴别思路与信息缺口。报告编辑后需重新确认复核；导出内容保留模型信息和局限，不构成正式医疗报告。</p></li></ol><div className="help-privacy"><LockKeyhole size={17}/><p><strong>关于数据</strong>图片选择后仅在浏览器内处理；实时调用时才会连同文字发送至 DeepSeek。本站不将病例写入持久存储，也不在本地存储病例。DeepSeek 按其服务政策处理请求。浏览器压缩可移除文件元数据，不能遮除图像内的个人信息。</p></div><p className="help-limit">当前版本尚未进行临床验证，不能用于真实患者的诊断、分诊或治疗决策。其他 X 光部位暂未支持。</p><button className="analyze-button" onClick={() => setHelpOpen(false)}>开始体验<ArrowRight size={16}/></button></section></div>}
      {zoomed && uploaded && <div ref={imageModal} className="modal-backdrop image-modal" role="dialog" aria-modal="true" aria-label="放大影像预览" onClick={(event) => { if (event.target === event.currentTarget) setZoomed(false); }}><button className="modal-close icon-button" onClick={() => setZoomed(false)} aria-label="关闭放大预览"><X size={22}/></button><img src={uploaded.data} alt="放大的用户上传胸部 X 光片"/><span>上传图像预览 · 请以原始医学影像为准</span></div>}
    </div>
  );
}

function ReportSection({ number, title, children }: { number: string; title: string; children: React.ReactNode }) {
  return <section className="report-section"><h4><span>{number}</span>{title}</h4>{children}</section>;
}
