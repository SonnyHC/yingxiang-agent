"use client";
/* eslint-disable @next/next/no-img-element -- Local medical-image data URLs must not pass through an image service. */

import { useCallback, useEffect, useId, useImperativeHandle, useLayoutEffect, useRef, useState, type DragEvent, type Ref } from "react";
import { Dialog } from "radix-ui";
import { AlertCircle, Expand, FolderPlus, Images, ImagePlus, Info, LoaderCircle, Plus, Replace, ShieldCheck, Trash2, Undo2, Upload, X } from "lucide-react";
import RadiographViewer, { defaultDisplay, type FilmDisplay, type FilmPosition } from './radiograph-viewer';
import ExampleCases, { type ExampleCase } from './example-cases';
import { redactImage, type RedactionRect } from '@/lib/image-redaction';
import type { ExampleImageSource } from '@/lib/public-example-transport';
import type { ImageRegion } from '@/lib/region-selection';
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
  redacted?: boolean;
  exampleSource?: ExampleImageSource;
};

export type RadiographChange = {
  kind: "remove" | "replace" | "redact" | "undo" | "draft-import";
  oldId?: string;
  newId?: string;
};

type UndoChange = {
  previous: UploadedRadiograph[];
  next: UploadedRadiograph[];
  index: number;
  label: string;
  revision: number;
  expires: number;
  display?: FilmDisplay;
  position?: FilmPosition;
};

type Props = {
  value: UploadedRadiograph[];
  onChange: (next: UploadedRadiograph[], change?: RadiographChange) => void;
  onActiveImageChange?: (id: string | null) => void;
  selectImageRequest?: { id: string };
  filePicker?: Ref<(forDraft?: boolean) => void>;
  draftImageIds?: string[];
  undoRevision?: number;
  projections: readonly string[];
  disabled?: boolean;
  studyLabel?: string;
  studyProjection?: string;
  onNewCase?: () => void;
  caseHasWork?: boolean;
  onSelectExample?: (example: ExampleCase) => void;
  exampleTriggerRef?: Ref<HTMLButtonElement>;
  examplesDisabled?: boolean;
  onError: (message: string) => void;
  onProcessingChange?: (processing: boolean) => void;
  region?: ImageRegion | null;
  onRegionChange?: (region: ImageRegion | null) => void;
  locateRegion?: { region: ImageRegion; revision: number } | null;
  selectRegionRequest?: number;
  onOpenConversation?: () => void;
};
type Batch = { controller: AbortController; base: UploadedRadiograph[] };
type CaseAction = { kind: "new" | "clear" } | { kind: "example"; example: ExampleCase };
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

export default function RadiographUploader({
  value, onChange, onActiveImageChange, selectImageRequest, filePicker, draftImageIds, undoRevision = 0,
  projections, disabled = false, onError, onProcessingChange, studyLabel, studyProjection,
  onNewCase, caseHasWork, onSelectExample, exampleTriggerRef, examplesDisabled,
  region, onRegionChange, locateRegion, selectRegionRequest, onOpenConversation,
}: Props) {
  const uid = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const draftImport = useRef(false);
  const replacementTarget = useRef<UploadedRadiograph | null>(null);
  const addRef = useRef<HTMLButtonElement>(null);
  const previewRef = useRef<HTMLButtonElement>(null);
  const thumbRefs = useRef(new Map<string, HTMLButtonElement>());
  const callbacks = useRef({ onChange, onError, onProcessingChange, onActiveImageChange });
  const valueRef = useRef(value);
  const batchRef = useRef<Batch | null>(null);
  const serialRef = useRef(0);
  const regionSerial = useRef(0);
  const lastLocation = useRef<number | undefined>(undefined);
  const mountedRef = useRef(true);
  const dragDepth = useRef(0);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [lastSelection, setLastSelection] = useState<Props["selectImageRequest"]>(undefined);
  const [locationRevision, setLocationRevision] = useState<number | undefined>(undefined);
  const [progress, setProgress] = useState<{ current: number; total: number } | null>(null);
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState("");
  const [retryId, setRetryId] = useState<string | null>(null);
  const [undo, setUndo] = useState<UndoChange | null>(null);
  const [notice, setNotice] = useState("");
  const [zoomed, setZoomed] = useState(false);
  const [examplesOpen, setExamplesOpen] = useState(false);
  const [caseAction, setCaseAction] = useState<CaseAction | null>(null);
  const [infoOpen, setInfoOpen] = useState(false);
  const [privacy, setPrivacy] = useState(false);
  const privacyRef = useRef(false);
  // Docked and full-screen viewers share display preferences for this case only.
  const [displays, setDisplays] = useState<Record<string, FilmDisplay>>({});
  const positions = useRef(new Map<string, FilmPosition>());
  const active = value.find((item) => item.id === selectedId) ?? value[0];
  const location = locateRegion && value.some(item => item.id === locateRegion.region.imageId) ? locateRegion : null;
  if (undo && (undo.next !== value || undo.revision !== undoRevision)) setUndo(null);
  // Consume each external navigation once. A manual series change must then win.
  if (lastSelection !== selectImageRequest) {
    setLastSelection(selectImageRequest);
    if (selectImageRequest && value.some(item => item.id === selectImageRequest.id)) {
      setSelectedId(selectImageRequest.id);
    }
  }
  if (locationRevision !== location?.revision) {
    setLocationRevision(location?.revision);
    if (location) {
      const id = location.region.imageId;
      setSelectedId(id);
      setDisplays(current => ({ ...current, [id]: { ...(current[id] ?? defaultDisplay), zoom: 1 } }));
    }
  }
  const processing = progress !== null;
  const totalBytes = value.reduce((sum, item) => sum + item.processedSize, 0);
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

  const changePrivacy = useCallback((next: boolean) => {
    privacyRef.current = next;
    setPrivacy(next);
    callbacks.current.onProcessingChange?.(next);
  }, []);
  const closeViewer = useCallback((open: boolean) => {
    setZoomed(open);
    if (!open && privacyRef.current) changePrivacy(false);
  }, [changePrivacy]);

  const viewerRegion = {
    display: displays[active?.id] ?? defaultDisplay,
    onDisplayChange: (display: FilmDisplay) => setDisplays(current => ({ ...current, [active.id]: display })),
    positions,
    region: region?.imageId === active?.id ? region : null,
    location: location && location.region.imageId === active?.id && region?.id === location.region.id ? location : null,
    selectRegionRequest,
    onSelectRegion: onRegionChange && ((selection: Omit<ImageRegion, 'id'>) => {
      regionSerial.current = Math.max(regionSerial.current, region?.id ?? 0) + 1;
      if (zoomed) closeViewer(false);
      onRegionChange({ ...selection, id: regionSerial.current });
    }),
  };

  useLayoutEffect(() => {
    if (location && lastLocation.current !== location.revision) {
      lastLocation.current = location.revision;
      regionSerial.current = Math.max(regionSerial.current, location.region.id);
      if (region !== location.region) onRegionChange?.(location.region);
    } else if (region && (region.imageId !== active?.id || valueRef.current.find(item => item.id === region.imageId)?.data !== active.data)) {
      onRegionChange?.(null);
    }
    if (!location) lastLocation.current = undefined;
    if (!value.length) regionSerial.current = 0;
  }, [value, active, region, location, onRegionChange]);

  useLayoutEffect(() => {
    callbacks.current = { onChange, onError, onProcessingChange, onActiveImageChange };
    if (privacyRef.current && valueRef.current !== value) closeViewer(false);
    valueRef.current = value;
    // An external reset/replacement cancels even when both arrays are empty.
    // Parent state changes caused only by onProcessingChange do not cancel work.
    if (batchRef.current && batchRef.current.base !== value) cancelBatch();
  }, [value, onChange, onError, onProcessingChange, onActiveImageChange, closeViewer]);

  useLayoutEffect(() => {
    callbacks.current.onActiveImageChange?.(active?.id ?? null);
    if (active?.id) thumbRefs.current.get(active.id)?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [active?.id]);

  useEffect(() => {
    if (!undo) return;
    const timer = window.setTimeout(() => setUndo(current => current === undo ? null : current), undo.expires - performance.now());
    return () => window.clearTimeout(timer);
  }, [undo]);

  useEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    const cancel = () => { draftImport.current = false; replacementTarget.current = null; input.multiple = true; };
    input.addEventListener('cancel', cancel);
    return () => input.removeEventListener('cancel', cancel);
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      const batch = batchRef.current;
      batchRef.current = null;
      batch?.controller.abort();
      if (batch || privacyRef.current) callbacks.current.onProcessingChange?.(false);
    };
  }, []);

  function nextImageId(images: UploadedRadiograph[]) {
    let id: string;
    do { id = `image-${++serialRef.current}`; } while (images.some(item => item.id === id));
    return id;
  }

  async function saveRedactions(rectangles: RedactionRect[], signal: AbortSignal) {
    const original = active;
    if (!original) return;
    const rendered = await redactImage(original.data, original.width, original.height, rectangles, signal);
    signal.throwIfAborted();
    if (!mountedRef.current || !valueRef.current.includes(original)) throw new Error('影像已改变，本次遮盖未保存，请重新打开工具。');
    const size = valueRef.current.reduce((sum, item) => sum + (item.id === original.id ? rendered.processedSize : item.processedSize), 0);
    if (size > MAX_RADIOGRAPH_BYTES) throw new Error('遮盖后图片总量超过 8 MiB，请减少图片后重试。');
    // Old crop references must never resolve to a replacement image.
    const id = nextImageId(valueRef.current);
    setSelectedId(id);
    publish(valueRef.current.map(item => item.id === original.id ? { ...item, ...rendered, id, redacted: true, exampleSource: undefined } : item),
      { kind: "redact", oldId: original.id, newId: id });
    closeViewer(false); reportError('');
    setNotice('遮盖已保存，下次发送将使用遮盖后的影像。');
  }

  function reportError(message: string, retryReplacementId: string | null = null) {
    setError(message);
    setRetryId(retryReplacementId);
    callbacks.current.onError(message);
  }

  function publish(next: UploadedRadiograph[], change?: RadiographChange) {
    const previous = valueRef.current;
    const removed = previous.filter(image => !next.some(item => item.id === image.id));
    // Retain one original only until the next edit, submission or timeout.
    if (next.length && removed.length === 1 && (change?.kind === "remove" || change?.kind === "replace")) {
      const original = removed[0];
      const index = previous.indexOf(original);
      setUndo({
        previous, next, index, revision: undoRevision, expires: performance.now() + 10_000,
        label: `已${change.kind === "replace" ? "替换" : "删除"}第 ${index + 1} 张影像`,
        display: displays[original.id], position: positions.current.get(original.id),
      });
    } else setUndo(null);
    if (removed.length) {
      for (const image of removed) positions.current.delete(image.id);
      setDisplays(current => {
        const nextDisplays = { ...current };
        for (const image of removed) delete nextDisplays[image.id];
        return nextDisplays;
      });
    }
    valueRef.current = next;
    callbacks.current.onChange(next, change);
  }

  function restoreImage() {
    if (!undo || disabled || processing || undo.next !== valueRef.current || undo.revision !== undoRevision) return;
    if (performance.now() >= undo.expires) { setUndo(null); return; }
    const { previous, index, display, position } = undo;
    const { id } = previous[index];
    publish(previous, { kind: "undo" });
    if (display) setDisplays(current => ({ ...current, [id]: display }));
    if (position) positions.current.set(id, position);
    setSelectedId(id);
    reportError("");
    setNotice(`已恢复第 ${index + 1} 张原片。`);
    requestAnimationFrame(() => thumbRefs.current.get(id)?.focus());
  }

  async function addFiles(files: File[], original: UploadedRadiograph | null = null, forDraft = false) {
    if (!files.length || disabled) return;
    if (batchRef.current) { reportError("正在处理上一批图片，请等待完成或先取消处理。"); return; }
    const base = valueRef.current;
    if (original && !base.includes(original)) { reportError("影像已改变，请重新选择要替换的影像。"); return; }
    if (original && files.length !== 1) { reportError("请只选择一张影像进行替换。", original.id); return; }
    const retained = original ? base.filter(item => item !== original) : base;
    if (retained.length >= MAX_RADIOGRAPH_IMAGES) { reportError(`同次检查最多 ${MAX_RADIOGRAPH_IMAGES} 张，请先删除不需要的图片。`); return; }
    const batch: Batch = { controller: new AbortController(), base };
    batchRef.current = batch;
    reportError("");
    setNotice("");
    setProgress({ current: 1, total: files.length });
    callbacks.current.onProcessingChange?.(true);
    const added: UploadedRadiograph[] = [];
    const failures: string[] = [];
    let bytes = retained.reduce((sum, item) => sum + item.processedSize, 0);
    const current = () => mountedRef.current && batchRef.current === batch && valueRef.current === base && !batch.controller.signal.aborted;
    try {
      for (let index = 0; index < files.length; index++) {
        if (!current()) return;
        if (retained.length + added.length >= MAX_RADIOGRAPH_IMAGES) {
          failures.push(`已达到 ${MAX_RADIOGRAPH_IMAGES} 张上限，其余 ${files.length - index} 个文件未添加。`);
          break;
        }
        setProgress({ current: index + 1, total: files.length });
        const file = files[index];
        try {
          const prepared = await prepareImage(file, batch.controller.signal);
          if (!current()) return;
          if (bytes + prepared.processedSize > MAX_RADIOGRAPH_BYTES) throw new Error(`处理后图片总量超过 ${formatBytes(MAX_RADIOGRAPH_BYTES)}，请减少图片或缩小原图。`);
          const id = nextImageId([...base, ...added]);
          added.push({ ...prepared, id, projection: UNKNOWN_PROJECTION });
          bytes += prepared.processedSize;
        } catch (cause) {
          if (!current()) return;
          const reason = cause instanceof Error ? cause.message : "图片处理失败，请重试。";
          failures.push(original ? reason : `第 ${index + 1} 个文件：${reason}`);
        }
      }
      if (!current()) return;
      // Commit once, after all files settle. A bad file never removes existing/good images.
      batchRef.current = null;
      if (original) {
        const replacement = added[0];
        if (!replacement) {
          reportError(`替换第 ${base.indexOf(original) + 1} 张失败，原片已保留。\n${failures[0]}`, original.id);
          return;
        }
        publish(base.map(item => item === original ? replacement : item),
          { kind: "replace", oldId: original.id, newId: replacement.id });
        setSelectedId(replacement.id);
        closeViewer(false);
        return;
      }
      if (added.length) {
        publish([...base, ...added], forDraft && !base.length ? { kind: "draft-import" } : undefined);
        setSelectedId(added[0].id);
        closeViewer(false);
      }
      setNotice(added.length ? `已添加 ${added.length} 张，当前共 ${base.length + added.length} 张。` : "未添加图片，已选图片保持不变。");
      if (failures.length) {
        const outcome = added.length ? `已添加 ${added.length} 张。` : base.length ? "补片失败，原片和已有记录已保留。" : "图片未添加。";
        reportError([outcome, ...failures.slice(0, 4), ...(failures.length > 4 ? [`另有 ${failures.length - 4} 个文件未添加。`] : [])].join("\n"));
      }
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
    const following = next.find(item => item.id === active?.id) ?? next[Math.min(index, next.length - 1)];
    publish(next, { kind: "remove", oldId: id });
    setSelectedId(following?.id ?? null);
    closeViewer(false);
    reportError("");
    setNotice(`已删除图片。${cancelled ? "未完成的上传已取消。" : ""}`);
    requestAnimationFrame(() => (following ? thumbRefs.current.get(following.id) : addRef.current)?.focus());
  }

  function clearImages() {
    if (disabled) return;
    cancelBatch();
    publish([]);
    setSelectedId(null);
    closeViewer(false);
    reportError("");
    setNotice("已清空图片并取消未完成的处理。");
    if (inputRef.current) inputRef.current.value = "";
    requestAnimationFrame(() => addRef.current?.focus());
  }

  function applyCaseAction(action: CaseAction) {
    setCaseAction(null);
    cancelBatch();
    setUndo(null);
    if (action.kind === "example") onSelectExample?.(action.example);
    else if (onNewCase) onNewCase();
    else clearImages();
  }
  function requestCaseAction(action: CaseAction) {
    if (caseHasWork) setCaseAction(action);
    else applyCaseAction(action);
  }
  function removeFromSeries(id: string) {
    if (value.length === 1 && onNewCase) requestCaseAction({ kind: "clear" });
    else removeImage(id);
  }
  function isFileDrag(event: DragEvent) { return Array.from(event.dataTransfer.types).includes("Files"); }
  function resetDrag() { dragDepth.current = 0; setDragging(false); }
  function onDrop(event: DragEvent) {
    event.preventDefault();
    resetDrag();
    void addFiles(Array.from(event.dataTransfer.files));
  }

  const activeIndex = active ? value.indexOf(active) : -1;
  const displayProjection = (item: UploadedRadiograph) => projectionLabel(
    item.projection && item.projection !== UNKNOWN_PROJECTION ? item.projection : value.length === 1 ? studyProjection : undefined
  );
  const seriesTitle = (item: UploadedRadiograph, index: number) => {
    const projection = displayProjection(item);
    if (projection.startsWith("PA（")) return "后前位 · PA";
    if (projection.startsWith("AP（")) return "前后位 · AP";
    return projection === "自动识别" ? `影像 ${String(index + 1).padStart(2, "0")}` : projection;
  };
  const full = value.length >= MAX_RADIOGRAPH_IMAGES;
  const importDisabled = disabled || processing || full;
  const retryTarget = value.find(item => item.id === retryId);
  function openFilePicker() {
    draftImport.current = false;
    inputRef.current?.click();
  }
  useImperativeHandle(filePicker, () => (forDraft = false) => {
    if (importDisabled || !inputRef.current) return;
    replacementTarget.current = null;
    draftImport.current = forDraft;
    inputRef.current.multiple = true;
    inputRef.current.click();
  }, [importDisabled]);
  function openReplacement(original: UploadedRadiograph) {
    const input = inputRef.current;
    if (!input || disabled || processing) return;
    draftImport.current = false;
    replacementTarget.current = original;
    input.multiple = false;
    input.click();
  }

  return (
    <section className={`radiograph-uploader${dragging ? " radiograph-uploader--dragging" : ""}`} aria-label="同次检查影像"
      onDragEnter={(event) => { if (!isFileDrag(event)) return; event.preventDefault(); dragDepth.current++; if (!importDisabled) setDragging(true); }}
      onDragOver={(event) => { if (!isFileDrag(event)) return; event.preventDefault(); event.dataTransfer.dropEffect = importDisabled ? "none" : "copy"; }}
      onDragLeave={(event) => { event.preventDefault(); dragDepth.current = Math.max(0, dragDepth.current - 1); if (!dragDepth.current) setDragging(false); }}
      onDrop={onDrop}>
      <aside className="ru-series" aria-label="影像序列">
        <div className="ru-series-head">
          <div className="ru-series-title"><h2>影像序列</h2>
            {onNewCase && <button type="button" className="ru-new-case" onClick={() => requestCaseAction({ kind: "new" })}><FolderPlus size={15}/>新建病例</button>}
          </div>
          <input ref={inputRef} id={`${uid}-files`} type="file" multiple accept={ACCEPTED_FILES.join(",")} className="ru-file-input" tabIndex={-1} aria-label="选择脱敏 X 光图片或 DICOM" disabled={disabled || processing} onChange={(event) => {
            const files = Array.from(event.currentTarget.files ?? []);
            const original = replacementTarget.current;
            const forDraft = draftImport.current;
            draftImport.current = false;
            replacementTarget.current = null;
            event.currentTarget.value = "";
            event.currentTarget.multiple = true;
            void addFiles(files, original, forDraft);
          }}/>
          <button ref={addRef} type="button" className="ru-import" disabled={importDisabled} aria-describedby={full ? `${uid}-capacity` : undefined} onClick={openFilePicker}><Plus size={17}/>{value.length ? "本例补片" : "导入影像"}</button>
          {onSelectExample && active && <button type="button" ref={exampleTriggerRef} className="ru-import ru-change-example" disabled={examplesDisabled || disabled} onClick={() => setExamplesOpen(true)}><Images size={16}/>教学示例</button>}
        </div>
        {full && <p id={`${uid}-capacity`} className="ru-capacity" role="status">已有 {value.length} / {MAX_RADIOGRAPH_IMAGES} 张，删除一张后可继续添加。</p>}
        {value.length > 0 && <ol className="ru-thumbnails" aria-label="已选影像，可切换预览">
          {value.map((item, index) => {
            const hasDraft = draftImageIds?.includes(item.id);
            return <li key={item.id} data-radiograph-id={item.id}>
              <button type="button" ref={(node) => { if (node) thumbRefs.current.set(item.id, node); else thumbRefs.current.delete(item.id); }}
                className="ru-thumbnail" aria-pressed={active?.id === item.id}
                aria-label={`查看第 ${index + 1} 张，${displayProjection(item)}${hasDraft ? "，有草稿" : ""}`}
                title={item.name} onClick={() => setSelectedId(item.id)}>
                <span className="ru-thumb-image"><img src={item.data} alt=""/></span>
                <span className="ru-thumb-copy">
                  <strong>{seriesTitle(item, index)}</strong>
                  <small>{index + 1} / {value.length}{hasDraft && <span className="ru-thumb-draft">有稿</span>}</small>
                </span>
              </button>
              <button type="button" className="ru-remove" disabled={disabled} aria-label={`删除第 ${index + 1} 张影像`} title={`删除第 ${index + 1} 张影像`} onClick={() => removeFromSeries(item.id)}><Trash2 size={15}/><span>删除</span></button>
            </li>;
          })}
        </ol>}
        <div className="ru-series-actions">
          {active && <button type="button" className="ru-replace" disabled={disabled || processing} onClick={() => openReplacement(active)}><Replace size={16}/>替换此图</button>}
          {active && <button type="button" disabled={disabled || processing} onClick={() => { setZoomed(true); changePrivacy(true); }}><ShieldCheck size={16}/>{active.redacted ? "继续隐私遮盖" : "隐私遮盖"}</button>}
          <button type="button" onClick={() => setInfoOpen(true)}><Info size={16}/>{active ? "影像信息" : "导入说明"}</button>
        </div>
      </aside>

      <div className="ru-stage" aria-busy={processing}>
        {active ? <>
          <div className="ru-film-header">
            <div><strong>{studyLabel || "普通 X 光片"}</strong><span>{displayProjection(active)}</span></div>
            <button type="button" ref={previewRef} aria-label={`放大预览第 ${activeIndex + 1} 张影像，${displayProjection(active)}`} title="全屏阅片" onClick={() => setZoomed(true)}><Expand size={17}/></button>
          </div>
          {zoomed ? <div className="ru-film-backdrop"><img src={active.data} alt=""/></div> :
            <RadiographViewer key={active.id + active.data.slice(-48)} image={active} {...viewerRegion} privacy={false} onPrivacyChange={changePrivacy} onSave={saveRedactions} embedded filmCount={`${activeIndex + 1} / ${value.length}`} onOpenConversation={onOpenConversation}/>}
        </> : <div className="ru-empty">
          <ImagePlus size={42} strokeWidth={1.15} aria-hidden="true"/>
          <h3>导入同一次检查的影像</h3>
          <p>拖入 X 光片{onSelectExample ? "，或从教学示例开始" : "，或选择本机文件"}</p>
          <div className="ru-empty-actions">
            <button type="button" className="ru-empty-import" disabled={importDisabled} onClick={openFilePicker}><Plus size={16}/>选择文件</button>
            {onSelectExample && <button type="button" ref={exampleTriggerRef} className="ru-empty-import ru-example-start" disabled={examplesDisabled || disabled} onClick={() => setExamplesOpen(true)}><Images size={16}/>教学示例</button>}
          </div>
          <small>PNG、JPEG、WebP 或 DICOM</small>
        </div>}
        {dragging && <div className="ru-drag-hint"><Upload size={26}/><span>松开以添加到本次检查</span></div>}
        {processing && <div className="ru-processing"><span role="status"><LoaderCircle size={15} className="ru-spinner"/>正在处理 {progress.current} / {progress.total}</span><button type="button" disabled={disabled} onClick={() => { cancelBatch(); setNotice("已取消本批处理。"); addRef.current?.focus(); }}>取消处理</button></div>}
        {error && <div className="ru-error" role="alert"><AlertCircle size={16}/><p>{error}</p>
          {retryTarget && !disabled && !processing ? <button type="button" onClick={() => openReplacement(retryTarget)}>重新选择</button>
            : !retryId && !importDisabled && <button type="button" onClick={openFilePicker}>重新选择</button>}
          <button type="button" aria-label="关闭图片错误提示" onClick={() => reportError("")}><X size={15}/></button>
        </div>}
        {undo && <div className="ru-undo" role="status">
          <span>{undo.label}，10 秒内可撤销</span>
          <button type="button" disabled={disabled || processing || privacy} onClick={restoreImage}><Undo2 size={15}/>撤销</button>
        </div>}
      </div>
      <span className="ru-sr-only" role="status" aria-live="polite">{notice}</span>

      <Dialog.Root open={infoOpen} onOpenChange={setInfoOpen}>
        <Dialog.Portal><Dialog.Overlay className="ru-modal-overlay"/><Dialog.Content className="ru-sheet" onCloseAutoFocus={event => { event.preventDefault(); addRef.current?.focus(); }}>
          <div className="ru-sheet-head"><Dialog.Title>{active ? "影像信息" : "导入说明"}</Dialog.Title><Dialog.Close asChild><button type="button" aria-label="关闭影像信息"><X size={18}/></button></Dialog.Close></div>
          <Dialog.Description>每次检查最多 {MAX_RADIOGRAPH_IMAGES} 张。已用 {formatBytes(totalBytes)} / {formatBytes(MAX_RADIOGRAPH_BYTES)}。</Dialog.Description>
          {active && <div className="ru-image-details">
            <strong>{active.name}</strong><span>{active.width} × {active.height} px · {formatBytes(active.processedSize)}</span>
            <label htmlFor={`${uid}-projection`}>第 {activeIndex + 1} 张体位</label>
            <select id={`${uid}-projection`} disabled={disabled || processing} value={active.projection} onChange={event => { cancelBatch(); publish(valueRef.current.map(item => item.id === active.id ? { ...item, projection: event.target.value } : item)); }}>
              {projectionOptions.map(option => <option key={option} value={option}>{projectionLabel(option)}</option>)}
            </select>
            <div className="ru-manage">
              <button type="button" disabled={disabled} onClick={() => { setInfoOpen(false); removeFromSeries(active.id); }}><Trash2 size={15}/>删除当前影像</button>
              {value.length > 1 && <button type="button" disabled={disabled} onClick={() => { setInfoOpen(false); requestCaseAction({ kind: "clear" }); }}>清空序列</button>}
            </div>
          </div>}
          <p>请添加同次检查的脱敏影像。单张图片原文件上限 {formatBytes(MAX_RADIOGRAPH_BYTES)}，DICOM 上限 {formatBytes(MAX_DICOM_BYTES)}，支持单帧、原生未压缩的 CR/DX 灰度片。</p>
          <p>图片在本机转换为 JPEG，长边最多 {MAX_EDGE} 像素。隐私遮盖可移除画面中的姓名或编号。</p>
          {active?.sourceFormat === 'dicom' && <div className="ru-dicom-notes">{active.processingNotes?.map(note => <p key={note}>{note}</p>)}<p>分析使用转换后的 JPEG，原始 DICOM 和患者标签保留在本机。</p></div>}
        </Dialog.Content></Dialog.Portal>
      </Dialog.Root>
      {onSelectExample && <Dialog.Root open={examplesOpen} onOpenChange={setExamplesOpen}>
        <Dialog.Portal><Dialog.Overlay className="ru-modal-overlay"/><Dialog.Content className="ru-sheet ru-example-sheet" onCloseAutoFocus={event => { event.preventDefault(); addRef.current?.focus(); }}>
          <div className="ru-sheet-head"><Dialog.Title>教学示例</Dialog.Title><Dialog.Close asChild><button type="button" aria-label="关闭教学示例"><X size={18}/></button></Dialog.Close></div>
          <Dialog.Description>选择一例公开影像，开始一次新的检查。</Dialog.Description>
          <ExampleCases disabled={examplesDisabled || processing} onSelect={example => { setExamplesOpen(false); requestCaseAction({ kind: "example", example }); }} hideHeading/>
        </Dialog.Content></Dialog.Portal>
      </Dialog.Root>}
      <Dialog.Root open={Boolean(caseAction)} onOpenChange={open => { if (!open) setCaseAction(null); }}>
        <Dialog.Portal><Dialog.Overlay className="ru-modal-overlay"/><Dialog.Content className="ru-sheet ru-case-sheet" onCloseAutoFocus={event => { event.preventDefault(); addRef.current?.focus(); }}>
          <Dialog.Title>{caseAction?.kind === "example" ? `载入${caseAction.example.title}？` : caseAction?.kind === "clear" ? (value.length === 1 ? "删除最后一张影像？" : "清空本例全部影像？") : "新建病例？"}</Dialog.Title>
          <Dialog.Description>当前病例的影像、病史、对话和报告草稿将一起清空。</Dialog.Description>
          <div className="ru-case-actions">
            <Dialog.Close asChild><button type="button">保留当前病例</button></Dialog.Close>
            <button type="button" onClick={() => { if (caseAction) applyCaseAction(caseAction); }}>{caseAction?.kind === "example" ? "载入新病例" : caseAction?.kind === "clear" ? "删除并清空病例" : "确认新建"}</button>
          </div>
        </Dialog.Content></Dialog.Portal>
      </Dialog.Root>
      <Dialog.Root open={zoomed && Boolean(active)} onOpenChange={closeViewer}>
        <Dialog.Portal>
          <Dialog.Overlay className="ru-modal-overlay"/>
          <Dialog.Content className="ru-modal ru-tools-modal" onCloseAutoFocus={(event) => { event.preventDefault(); (previewRef.current ?? addRef.current)?.focus(); }}>
            <div className="ru-modal-heading"><div><Dialog.Title>影像放大预览 · 第 {activeIndex + 1} 张</Dialog.Title><Dialog.Description>{active && displayProjection(active)} · {active?.width} × {active?.height} px · 请以原始医学影像为准</Dialog.Description></div><Dialog.Close asChild><button type="button" className="ru-icon-button" aria-label="关闭放大预览"><X size={20} aria-hidden="true"/></button></Dialog.Close></div>
            {active && <RadiographViewer key={active.id + active.data.slice(-48)} image={active} {...viewerRegion} privacy={privacy} onPrivacyChange={changePrivacy} onSave={saveRedactions}/>}
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </section>
  );
}
