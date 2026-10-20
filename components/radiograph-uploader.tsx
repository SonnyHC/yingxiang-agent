"use client";
/* eslint-disable @next/next/no-img-element -- Local medical-image data URLs must not pass through an image service. */

import { useEffect, useId, useLayoutEffect, useRef, useState, type DragEvent } from "react";
import { Dialog } from "radix-ui";
import { AlertCircle, Check, FileImage, ImagePlus, LoaderCircle, RotateCcw, Trash2, Upload, X, ZoomIn, ZoomOut } from "lucide-react";
import { MAX_RADIOGRAPH_BYTES, MAX_RADIOGRAPH_IMAGES } from "@/lib/radiography";
import { MAX_DICOM_BYTES, type DicomStudyHints } from "@/lib/dicom";
import { isDicomFile, renderDicom } from "@/lib/dicom-browser";
import "./radiograph-uploader.css";

export type UploadedRadiograph = {
  id: string;
  data: string;
  name: string;
  width: number;
  height: number;
  originalSize: number;
  processedSize: number;
  projection: string;
  sourceFormat?: 'dicom' | 'raster';
  studyHints?: DicomStudyHints;
  processingNotes?: string[];
};

type Props = {
  value: UploadedRadiograph[];
  onChange: (next: UploadedRadiograph[]) => void;
  projections: readonly string[];
  disabled?: boolean;
  onError: (message: string) => void;
  onProcessingChange?: (processing: boolean) => void;
};
type Batch = { controller: AbortController; base: UploadedRadiograph[] };
const UNKNOWN_PROJECTION = "体位不明";
const MAX_EDGE = 2000;
const ACCEPTED_TYPES = ["image/png", "image/jpeg", "image/webp"];
const ACCEPTED_FILES = [...ACCEPTED_TYPES, "application/dicom", ".dcm", ".dicom"];
const projectionLabel = (value?: string) => !value || value === UNKNOWN_PROJECTION ? "自动识别" : value;

function formatBytes(size: number) {
  return size >= 1024 * 1024 ? `${(size / (1024 * 1024)).toFixed(2)} MiB` : `${Math.ceil(size / 1024)} KiB`;
}

/** The padding bytes of base64 are not part of the decoded image payload. */
function dataUrlBytes(data: string) {
  const encoded = data.slice(data.indexOf(",") + 1);
  return Math.floor(encoded.length * 3 / 4) - (encoded.endsWith("==") ? 2 : encoded.endsWith("=") ? 1 : 0);
}

async function prepareImage(file: File, signal: AbortSignal): Promise<Omit<UploadedRadiograph, "id" | "projection">> {
  signal.throwIfAborted();
  if (await isDicomFile(file)) {
    const rendered = await renderDicom(file, signal);
    // Never propagate a DICOM filename, original buffer or arbitrary metadata.
    return { ...rendered, name: "本地 DICOM 影像", originalSize: file.size };
  }
  if (!ACCEPTED_TYPES.includes(file.type)) throw new Error("格式不支持，请使用 PNG、JPEG、WebP 或支持的单帧普通片 DICOM。");
  if (!file.size) throw new Error("文件为空，请重新导出图片。");
  if (file.size > MAX_RADIOGRAPH_BYTES) throw new Error(`原文件超过 ${formatBytes(MAX_RADIOGRAPH_BYTES)}。`);
  signal.throwIfAborted();
  const temporaryUrl = URL.createObjectURL(file);
  const source = new Image();
  try {
    await new Promise<void>((resolve, reject) => {
      const finish = (error?: Error) => {
        clearTimeout(timer);
        source.onload = null;
        source.onerror = null;
        signal.removeEventListener("abort", abort);
        if (error) reject(error); else resolve();
      };
      const abort = () => { source.src = ""; finish(new DOMException("图片处理已取消", "AbortError")); };
      const timer = window.setTimeout(() => finish(new Error("读取图片超时，请重新导出后重试。")), 30_000);
      source.onload = () => finish();
      source.onerror = () => finish(new Error("无法读取此图片，请确认文件完整后重试。"));
      signal.addEventListener("abort", abort, { once: true });
      source.src = temporaryUrl;
    });
    signal.throwIfAborted();
    if (source.naturalWidth < 16 || source.naturalHeight < 16) throw new Error("图片尺寸过小，请选择可清晰查看的影像。");
    const scale = Math.min(1, MAX_EDGE / Math.max(source.naturalWidth, source.naturalHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(source.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(source.naturalHeight * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("当前浏览器无法处理图片，请更换浏览器后重试。");
    context.fillStyle = "#000000";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(source, 0, 0, canvas.width, canvas.height);
    const data = canvas.toDataURL("image/jpeg", 0.9);
    if (!data.startsWith("data:image/jpeg;base64,")) throw new Error("图片转换失败，请更换浏览器后重试。");
    return { data, name: file.name, width: canvas.width, height: canvas.height, originalSize: file.size, processedSize: dataUrlBytes(data), sourceFormat: 'raster' };
  } finally {
    source.onload = null;
    source.onerror = null;
    source.src = "";
    URL.revokeObjectURL(temporaryUrl);
  }
}

export default function RadiographUploader({ value, onChange, projections, disabled = false, onError, onProcessingChange }: Props) {
  const uid = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const addRef = useRef<HTMLButtonElement>(null);
  const previewRef = useRef<HTMLButtonElement>(null);
  const zoomViewportRef = useRef<HTMLDivElement>(null);
  const thumbRefs = useRef(new Map<string, HTMLButtonElement>());
  const callbacks = useRef({ onChange, onError, onProcessingChange });
  const valueRef = useRef(value);
  const batchRef = useRef<Batch | null>(null);
  const serialRef = useRef(0);
  const mountedRef = useRef(true);
  const dragDepth = useRef(0);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [progress, setProgress] = useState<{ current: number; total: number } | null>(null);
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [zoomed, setZoomed] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [display, setDisplay] = useState({ id: "", brightness: 100, contrast: 100 });
  const active = value.find((item) => item.id === selectedId) ?? value[0];
  const processing = progress !== null;
  const totalBytes = value.reduce((sum, item) => sum + item.processedSize, 0);
  const brightness = display.id === active?.id ? display.brightness : 100;
  const contrast = display.id === active?.id ? display.contrast : 100;
  const displayStyle = { filter: `brightness(${brightness}%) contrast(${contrast}%)` };
  const projectionOptions = [...new Set([UNKNOWN_PROJECTION, ...projections, ...(active?.projection ? [active.projection] : [])])];

  function cancelBatch() {
    const batch = batchRef.current;
    if (!batch) return false;
    batchRef.current = null;
    batch.controller.abort();
    setProgress(null);
    callbacks.current.onProcessingChange?.(false);
    return true;
  }

  useLayoutEffect(() => {
    callbacks.current = { onChange, onError, onProcessingChange };
    valueRef.current = value;
    // An external reset/replacement cancels even when both arrays are empty.
    // Parent state changes caused only by onProcessingChange do not cancel work.
    if (batchRef.current && batchRef.current.base !== value) cancelBatch();
  }, [value, onChange, onError, onProcessingChange]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      const batch = batchRef.current;
      batchRef.current = null;
      batch?.controller.abort();
      if (batch) callbacks.current.onProcessingChange?.(false);
    };
  }, []);

  useLayoutEffect(() => {
    const viewport = zoomViewportRef.current;
    if (!viewport) return;
    // Keep the anatomy in view when zooming a portrait image on a wide display.
    viewport.scrollLeft = (viewport.scrollWidth - viewport.clientWidth) / 2;
    viewport.scrollTop = (viewport.scrollHeight - viewport.clientHeight) / 2;
  }, [zoom, zoomed, active?.id]);

  function reportError(message: string) {
    setError(message);
    callbacks.current.onError(message);
  }

  function publish(next: UploadedRadiograph[]) {
    valueRef.current = next;
    callbacks.current.onChange(next);
  }

  async function addFiles(files: File[]) {
    if (!files.length || disabled) return;
    if (batchRef.current) { reportError("正在处理上一批图片，请等待完成或先取消处理。"); return; }
    const base = valueRef.current;
    if (base.length >= MAX_RADIOGRAPH_IMAGES) { reportError(`同次检查最多 ${MAX_RADIOGRAPH_IMAGES} 张，请先删除不需要的图片。`); return; }
    const batch: Batch = { controller: new AbortController(), base };
    batchRef.current = batch;
    reportError("");
    setNotice("");
    setProgress({ current: 1, total: files.length });
    callbacks.current.onProcessingChange?.(true);
    const added: UploadedRadiograph[] = [];
    const failures: string[] = [];
    let bytes = base.reduce((sum, item) => sum + item.processedSize, 0);
    const current = () => mountedRef.current && batchRef.current === batch && valueRef.current === base && !batch.controller.signal.aborted;
    try {
      for (let index = 0; index < files.length; index++) {
        if (!current()) return;
        if (base.length + added.length >= MAX_RADIOGRAPH_IMAGES) {
          failures.push(`已达到 ${MAX_RADIOGRAPH_IMAGES} 张上限，其余 ${files.length - index} 个文件未添加。`);
          break;
        }
        setProgress({ current: index + 1, total: files.length });
        const file = files[index];
        try {
          const prepared = await prepareImage(file, batch.controller.signal);
          if (!current()) return;
          if (bytes + prepared.processedSize > MAX_RADIOGRAPH_BYTES) throw new Error(`添加后处理图片总量超过 ${formatBytes(MAX_RADIOGRAPH_BYTES)}，请减少图片或缩小原图。`);
          const usedIds = new Set([...base, ...added].map((item) => item.id));
          let id: string;
          do { id = `image-${++serialRef.current}`; } while (usedIds.has(id));
          added.push({ ...prepared, id, projection: UNKNOWN_PROJECTION });
          bytes += prepared.processedSize;
        } catch (cause) {
          if (!current()) return;
          const reason = cause instanceof Error ? cause.message : "图片处理失败，请重试。";
          failures.push(`第 ${index + 1} 个文件：${reason}`);
        }
      }
      if (!current()) return;
      // Commit once, after all files settle. A bad file never removes existing/good images.
      batchRef.current = null;
      if (added.length) {
        publish([...base, ...added]);
        setSelectedId(added[0].id);
        setZoomed(false);
      }
      setNotice(added.length ? `已添加 ${added.length} 张，当前共 ${base.length + added.length} 张。` : "未添加图片，已选图片保持不变。");
      if (failures.length) reportError(failures.slice(0, 4).join("\n") + (failures.length > 4 ? `\n另有 ${failures.length - 4} 个文件未添加。` : ""));
    } finally {
      // A cancelled older batch must never unset the busy state of a newer batch.
      if (batchRef.current === batch) batchRef.current = null;
      if (mountedRef.current && !batchRef.current) {
        setProgress(null);
        callbacks.current.onProcessingChange?.(false);
      }
    }
  }

  function removeImage(id: string) {
    if (disabled) return;
    const cancelled = cancelBatch();
    const previous = valueRef.current;
    const index = previous.findIndex((item) => item.id === id);
    const next = previous.filter((item) => item.id !== id);
    const following = next[Math.min(index, next.length - 1)];
    publish(next);
    setSelectedId(following?.id ?? null);
    setZoomed(false);
    reportError("");
    setNotice(`已删除图片。${cancelled ? "未完成的上传已取消。" : ""}`);
    requestAnimationFrame(() => (following ? thumbRefs.current.get(following.id) : addRef.current)?.focus());
  }

  function clearImages() {
    if (disabled) return;
    cancelBatch();
    publish([]);
    setSelectedId(null);
    setZoomed(false);
    reportError("");
    setNotice("已清空图片并取消未完成的处理。");
    if (inputRef.current) inputRef.current.value = "";
    requestAnimationFrame(() => addRef.current?.focus());
  }

  function isFileDrag(event: DragEvent) { return Array.from(event.dataTransfer.types).includes("Files"); }
  function resetDrag() { dragDepth.current = 0; setDragging(false); }
  function onDrop(event: DragEvent) {
    event.preventDefault();
    resetDrag();
    void addFiles(Array.from(event.dataTransfer.files));
  }

  return (
    <section className={`radiograph-uploader${dragging ? " radiograph-uploader--dragging" : ""}`} aria-label="同次检查影像"
      onDragEnter={(event) => { if (!isFileDrag(event)) return; event.preventDefault(); dragDepth.current++; if (!disabled && !processing) setDragging(true); }}
      onDragOver={(event) => { if (!isFileDrag(event)) return; event.preventDefault(); event.dataTransfer.dropEffect = disabled || processing ? "none" : "copy"; }}
      onDragLeave={(event) => { event.preventDefault(); dragDepth.current = Math.max(0, dragDepth.current - 1); if (!dragDepth.current) setDragging(false); }}
      onDrop={onDrop}>
      <header className="ru-toolbar">
        <span><FileImage size={16} aria-hidden="true"/>同次检查影像</span>
        <span className="ru-count">{value.length} / {MAX_RADIOGRAPH_IMAGES} 张</span>
        {(value.length > 0 || processing) && <button type="button" className="ru-text-button" disabled={disabled} onClick={clearImages}>清空</button>}
      </header>

      <div className="ru-stage" aria-busy={processing}>
        <span className="ru-arrival-glow" aria-hidden="true"><span className="ru-arrival-glint"/></span>
        {active ? <button ref={previewRef} type="button" className="ru-preview" aria-label={`放大预览第 ${value.indexOf(active) + 1} 张影像，${projectionLabel(active.projection)}`} onClick={() => { setZoom(1); setZoomed(true); }}>
          <img src={active.data} alt={`第 ${value.indexOf(active) + 1} 张 X 光影像，${projectionLabel(active.projection)}`} style={displayStyle}/>
          <span className="ru-preview-action"><ZoomIn size={16} aria-hidden="true"/>放大预览</span>
        </button> : <button type="button" className="ru-empty" aria-label="选择同次检查影像" disabled={disabled || processing} onClick={() => inputRef.current?.click()}>
          <ImagePlus size={36} strokeWidth={1.25} aria-hidden="true"/>
          <strong>添加同一次检查的 X 光片</strong>
          <p>点击此处选择，或拖入图片</p>
          <span>最多 {MAX_RADIOGRAPH_IMAGES} 张 · PNG / JPEG / WebP / DICOM</span>
        </button>}
        {dragging && <div className="ru-drag-hint"><Upload size={24} aria-hidden="true"/><span>松开以添加到本次检查</span></div>}
      </div>

      {value.length > 0 && <ol className="ru-thumbnails" aria-label="已选影像，可切换预览">
        {value.map((item, index) => <li key={item.id} data-radiograph-id={item.id}>
          <button type="button" ref={(node) => { if (node) thumbRefs.current.set(item.id, node); else thumbRefs.current.delete(item.id); }} className={`ru-thumbnail${active?.id === item.id ? " ru-thumbnail--selected" : ""}`} aria-pressed={active?.id === item.id} aria-label={`查看第 ${index + 1} 张，${projectionLabel(item.projection)}`} title={item.name} onClick={() => { setSelectedId(item.id); setZoom(1); }}>
            <img src={item.data} alt=""/>
            <span><b>{String(index + 1).padStart(2, "0")}</b><span>{projectionLabel(item.projection)}</span>{active?.id === item.id && <Check size={12} aria-hidden="true"/>}</span>
          </button>
        </li>)}
      </ol>}

      {active && <div className="ru-image-details">
        <div className="ru-file-details"><strong title={active.name}>{active.name}</strong><span>处理后 {active.width} × {active.height} px · {formatBytes(active.processedSize)}</span></div>
        <div className="ru-projection-row">
          <label htmlFor={`${uid}-projection`}>第 {value.indexOf(active) + 1} 张体位</label>
          <select id={`${uid}-projection`} disabled={disabled || processing} value={active.projection} onChange={(event) => { cancelBatch(); publish(valueRef.current.map((item) => item.id === active.id ? { ...item, projection: event.target.value } : item)); }}>
            {projectionOptions.map((option) => <option key={option} value={option}>{projectionLabel(option)}</option>)}
          </select>
          <button type="button" className="ru-icon-button ru-delete" aria-label={`删除第 ${value.indexOf(active) + 1} 张影像`} title="删除当前影像" disabled={disabled} onClick={() => removeImage(active.id)}><Trash2 size={16} aria-hidden="true"/></button>
        </div>
      </div>}

      <div className="ru-upload-row">
        <input ref={inputRef} id={`${uid}-files`} type="file" multiple accept={ACCEPTED_FILES.join(",")} className="ru-file-input" tabIndex={-1} aria-label="选择脱敏 X 光图片或 DICOM" disabled={disabled || processing || value.length >= MAX_RADIOGRAPH_IMAGES} onChange={(event) => { const files = Array.from(event.currentTarget.files ?? []); event.currentTarget.value = ""; void addFiles(files); }}/>
        <button ref={addRef} type="button" className="ru-add-button" aria-describedby={`${uid}-limits`} disabled={disabled || processing || value.length >= MAX_RADIOGRAPH_IMAGES} onClick={() => inputRef.current?.click()}><Upload size={15} aria-hidden="true"/>{value.length ? "继续添加" : "选择图片"}</button>
        <span className="ru-total">合计 {formatBytes(totalBytes)} / {formatBytes(MAX_RADIOGRAPH_BYTES)}</span>
      </div>
      {processing && <div className="ru-processing"><span role="status"><LoaderCircle size={15} className="ru-spinner" aria-hidden="true"/>正在处理 {progress.current} / {progress.total}</span><button type="button" className="ru-text-button" disabled={disabled} onClick={() => { cancelBatch(); setNotice("已取消本批处理，已选图片保持不变。"); requestAnimationFrame(() => addRef.current?.focus()); }}>取消处理</button></div>}
      <p id={`${uid}-limits`} className="ru-hint">图片原文件 ≤ {formatBytes(MAX_RADIOGRAPH_BYTES)}，DICOM ≤ {formatBytes(MAX_DICOM_BYTES)}；重绘后总量 ≤ {formatBytes(MAX_RADIOGRAPH_BYTES)}。DICOM 暂限单帧 CR/DX 原生未压缩灰度片，不支持压缩、多帧及 CT/MRI 等其他类别。请只添加同次检查的脱敏影像。</p>

      {active && <>
        <div className="ru-display-controls" aria-label="影像显示调整">
          <label>亮度<input type="range" min="50" max="150" step="5" aria-label="预览亮度" value={brightness} onChange={(event) => setDisplay({ id: active.id, brightness: Number(event.target.value), contrast })}/><span>{brightness}%</span></label>
          <label>对比度<input type="range" min="50" max="150" step="5" aria-label="预览对比度" value={contrast} onChange={(event) => setDisplay({ id: active.id, brightness, contrast: Number(event.target.value) })}/><span>{contrast}%</span></label>
          <button type="button" className="ru-icon-button" aria-label="恢复默认显示" title="恢复默认显示" onClick={() => setDisplay({ id: active.id, brightness: 100, contrast: 100 })}><RotateCcw size={15} aria-hidden="true"/></button>
          <p>亮度、对比度和缩放仅影响预览，不改变模型接收的图片。</p>
        </div>
        <p className="ru-hint ru-processing-note">图片在浏览器重绘为 JPEG（长边 ≤ {MAX_EDGE} px）以移除文件元数据。当前原文件 {formatBytes(active.originalSize)}；画面中的姓名等文字仍需上传前自行遮除。</p>
        {active.sourceFormat === 'dicom' && <div className="ru-dicom-notes" role="note">{active.processingNotes?.map((note) => <p key={note}>{note}</p>)}<p>只提交当前重绘 JPEG；不提交原 DICOM、患者标签或文件名。元数据提示不等于图像核对结果。</p></div>}
      </>}
      <p className="ru-sr-only" role="status" aria-live="polite">{notice}</p>
      {error && <div className="ru-error" role="alert"><AlertCircle size={16} aria-hidden="true"/><p>{error}</p><button type="button" className="ru-icon-button" aria-label="关闭图片错误提示" onClick={() => reportError("")}><X size={15} aria-hidden="true"/></button></div>}

      <Dialog.Root open={zoomed && Boolean(active)} onOpenChange={setZoomed}>
        <Dialog.Portal>
          <Dialog.Overlay className="ru-modal-overlay"/>
          <Dialog.Content className="ru-modal" onCloseAutoFocus={(event) => { event.preventDefault(); (previewRef.current ?? addRef.current)?.focus(); }}>
            <div className="ru-modal-heading"><div><Dialog.Title>影像放大预览 · 第 {active ? value.indexOf(active) + 1 : 1} 张</Dialog.Title><Dialog.Description>{projectionLabel(active?.projection)} · {active?.width} × {active?.height} px · 请以原始医学影像为准</Dialog.Description></div><Dialog.Close asChild><button type="button" className="ru-icon-button" aria-label="关闭放大预览"><X size={20} aria-hidden="true"/></button></Dialog.Close></div>
            <div className="ru-zoom-controls"><button type="button" className="ru-icon-button" aria-label="缩小预览" disabled={zoom <= 1} onClick={() => setZoom((current) => Math.max(1, current - 0.5))}><ZoomOut size={18} aria-hidden="true"/></button><span>{Math.round(zoom * 100)}%</span><button type="button" className="ru-icon-button" aria-label="放大预览" disabled={zoom >= 3} onClick={() => setZoom((current) => Math.min(3, current + 0.5))}><ZoomIn size={18} aria-hidden="true"/></button><button type="button" className="ru-text-button" onClick={() => setZoom(1)}>适应窗口</button></div>
            <div ref={zoomViewportRef} className="ru-modal-viewport" tabIndex={0} role="region" aria-label="放大影像区域，可滚动查看">
              <div className="ru-zoom-canvas" style={{ width: `${zoom * 100}%`, height: `${zoom * 100}%` }}>{active && <img src={active.data} alt={`放大的第 ${value.indexOf(active) + 1} 张 X 光影像，${projectionLabel(active.projection)}`} style={displayStyle}/>}</div>
            </div>
            <p className="ru-modal-note">放大后可滚动查看；按 Esc 关闭。显示调整不改变模型输入。</p>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </section>
  );
}
