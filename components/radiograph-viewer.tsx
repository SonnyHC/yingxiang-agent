"use client";
/* eslint-disable @next/next/no-img-element -- The local image must never reach an image proxy. */
import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent, type RefObject } from 'react';
import { CircleDashed, Contrast, Hand, Maximize, RotateCcw, ShieldCheck, Sun, Undo2, ZoomIn, ZoomOut } from 'lucide-react';
import { redactionRect, type ImagePoint, type RedactionRect } from '@/lib/image-redaction';
import { regionThumbnail, type ImageRegion } from '@/lib/region-selection';
import './radiograph-viewer.css';

export type FilmDisplay = { zoom: number; brightness: number; contrast: number; inverted: boolean };
export const defaultDisplay: FilmDisplay = { zoom: 1, brightness: 100, contrast: 100, inverted: false };
export type FilmPosition = ImagePoint & { revision?: number };

type Props = {
  image: { id: string; data: string; width: number; height: number };
  privacy: boolean;
  embedded?: boolean;
  filmCount?: string;
  display: FilmDisplay;
  onDisplayChange: (view: FilmDisplay) => void;
  positions: RefObject<Map<string, FilmPosition>>;
  onOpenConversation?: () => void;
  region?: ImageRegion | null;
  onSelectRegion?: (region: Omit<ImageRegion, 'id'>) => void;
  location?: { region: ImageRegion; revision: number } | null;
  selectRegionRequest?: number;
  onPrivacyChange: (value: boolean) => void;
  onSave: (rectangles: RedactionRect[], signal: AbortSignal) => Promise<void>;
};

export default function RadiographViewer({ image, privacy, onPrivacyChange, onSave, embedded = false, filmCount, region, onSelectRegion, location, selectRegionRequest, display, onDisplayChange, positions, onOpenConversation }: Props) {
  const viewport = useRef<HTMLDivElement>(null);
  const layer = useRef<HTMLDivElement>(null);
  const source = useRef<HTMLImageElement>(null);
  const controller = useRef<AbortController | null>(null);
  const pan = useRef<{ x: number; y: number; left: number; top: number } | null>(null);
  const [size, setSize] = useState({ width: 600, height: 480 });
  const [panel, setPanel] = useState<'zoom' | 'window' | 'region' | null>(null);
  const [request, setRequest] = useState(selectRegionRequest);
  const [locationRevision, setLocationRevision] = useState(location?.revision);
  const drag = useRef<{ pointerId: number; start: ImagePoint } | null>(null);
  const [outline, setOutline] = useState<RedactionRect | null>(null);
  // Masking uses a neutral, temporary view. Closing it restores the reading view.
  const [maskZoom, setMaskZoom] = useState(1);
  const { brightness, contrast, inverted } = display;
  const zoom = privacy ? maskZoom : display.zoom;
  const appliedScroll = useRef<ImagePoint | null>(null);
  const [rectangles, setRectangles] = useState<RedactionRect[]>([]);
  const [anchor, setAnchor] = useState<ImagePoint | null>(null);
  const [cursor, setCursor] = useState<ImagePoint | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [coordinates, setCoordinates] = useState({ x: '0', y: '0', width: '100', height: '40' });
  const scale = Math.min(size.width / image.width, size.height / image.height) * zoom;
  const width = image.width * scale, height = image.height * scale;
  const selection = anchor && cursor ? redactionRect(anchor, cursor, image.width, image.height) : null;
  const selecting = panel === 'region' && !privacy;
  const mark = !privacy && (outline ?? region);
  if (request !== selectRegionRequest) {
    setRequest(selectRegionRequest);
    if (selectRegionRequest) setPanel('region');
  }
  if (locationRevision !== location?.revision) {
    setLocationRevision(location?.revision);
    if (location) setPanel(null);
  }

  useEffect(() => {
    const element = viewport.current;
    if (!element) return;
    const observer = new ResizeObserver(() => {
      if (element.clientWidth && element.clientHeight) setSize({ width: element.clientWidth, height: element.clientHeight });
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  useEffect(() => () => controller.current?.abort(), []);
  // Store offsets in source pixels. A different viewport can have a different scale
  // and scrollbar range, so its initial clamping must not overwrite the user's pan.
  useLayoutEffect(() => {
    const element = viewport.current;
    if (!element || !element.clientWidth || !element.clientHeight) return;
    let offset = privacy ? undefined : positions.current.get(image.id);
    if (!privacy && location && offset?.revision !== location.revision) {
      const box = location.region;
      offset = { revision: location.revision, x: box.x + (box.width - image.width) / 2, y: box.y + (box.height - image.height) / 2 };
      positions.current.set(image.id, offset);
    }
    element.scrollLeft = (element.scrollWidth - element.clientWidth) / 2 + (offset?.x ?? 0) * scale;
    element.scrollTop = (element.scrollHeight - element.clientHeight) / 2 + (offset?.y ?? 0) * scale;
    appliedScroll.current = { x: element.scrollLeft, y: element.scrollTop };
  }, [scale, size, image.id, image.width, image.height, location, positions, privacy]);

  function rememberPosition(element: HTMLDivElement) {
    if (privacy || !element.clientWidth || !element.clientHeight) return;
    if (appliedScroll.current?.x === element.scrollLeft && appliedScroll.current.y === element.scrollTop) return;
    appliedScroll.current = null;
    positions.current.set(image.id, {
      revision: location?.revision,
      x: (element.scrollLeft - (element.scrollWidth - element.clientWidth) / 2) / scale,
      y: (element.scrollTop - (element.scrollHeight - element.clientHeight) / 2) / scale,
    });
  }

  useLayoutEffect(() => {
    if (selectRegionRequest || location?.revision !== undefined) viewport.current?.scrollIntoView({ block: 'nearest' });
  }, [selectRegionRequest, location?.revision]);

  function point(event: PointerEvent): ImagePoint {
    const bounds = layer.current!.getBoundingClientRect();
    return { x: Math.max(0, Math.min(image.width, (event.clientX - bounds.left) / bounds.width * image.width)), y: Math.max(0, Math.min(image.height, (event.clientY - bounds.top) / bounds.height * image.height)) };
  }
  function cancelDrag() {
    drag.current = null; pan.current = null; setOutline(null);
  }
  function startDrag(event: PointerEvent<HTMLDivElement>) {
    if (privacy || event.button !== 0 || !event.isPrimary) return;
    if (selecting && !layer.current?.contains(event.target as Node)) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    if (selecting) {
      setError('');
      drag.current = { pointerId: event.pointerId, start: point(event) };
    } else {
      setPanel(null);
      pan.current = { x: event.clientX, y: event.clientY, left: event.currentTarget.scrollLeft, top: event.currentTarget.scrollTop };
    }
  }
  function updateDrag(event: PointerEvent<HTMLDivElement>) {
    if (privacy || !event.isPrimary) return;
    if (drag.current?.pointerId === event.pointerId) {
      setOutline(redactionRect(drag.current.start, point(event), image.width, image.height));
    } else if (pan.current) {
      event.currentTarget.scrollLeft = pan.current.left - (event.clientX - pan.current.x);
      event.currentTarget.scrollTop = pan.current.top - (event.clientY - pan.current.y);
    }
  }
  function endDrag(event: PointerEvent<HTMLDivElement>) {
    if (!event.isPrimary) return;
    const gesture = drag.current;
    cancelDrag();
    if (!selecting || gesture?.pointerId !== event.pointerId || !onSelectRegion) return;
    const bounds = redactionRect(gesture.start, point(event), image.width, image.height);
    if (!bounds || bounds.width < 3 || bounds.height < 3 || Math.min(bounds.width, bounds.height) * scale < 5) {
      setError('请在影像上拖动，圈出稍大的区域。');
      return;
    }
    const img = source.current;
    if (!img?.complete || img.naturalWidth !== image.width || img.naturalHeight !== image.height) {
      setError('影像正在载入，请稍后重新圈选。');
      return;
    }
    let thumbnail: string;
    try { thumbnail = regionThumbnail(img, bounds); }
    catch { setError('生成预览失败，请重新圈选。'); return; }
    onSelectRegion({ ...bounds, imageId: image.id, thumbnail });
  }
  function addRectangle(rect: RedactionRect | null) {
    if (!rect || rect.width < 2 || rect.height < 2) { setError('区域太小，请选择完整的身份文字。'); return; }
    if (rectangles.length >= 30) { setError('最多添加 30 个区域，请保存后继续。'); return; }
    setRectangles(current => [...current, rect]); setError('');
  }
  function finishSelection(event: PointerEvent) {
    if (!privacy || saving) return;
    if (!anchor) { setAnchor(point(event)); setCursor(point(event)); }
    else { addRectangle(redactionRect(anchor, point(event), image.width, image.height)); setAnchor(null); setCursor(null); }
  }
  function setZoom(next: number) {
    if (privacy) setMaskZoom(next);
    else onDisplayChange({ ...display, zoom: next });
  }
  function fitView(resetWindow = false) {
    if (privacy) setMaskZoom(1);
    else {
      positions.current.set(image.id, { x: 0, y: 0, revision: location?.revision });
      onDisplayChange(resetWindow ? defaultDisplay : { ...display, zoom: 1 });
    }
    const element = viewport.current;
    if (element) {
      element.scrollLeft = (element.scrollWidth - element.clientWidth) / 2;
      element.scrollTop = (element.scrollHeight - element.clientHeight) / 2;
    }
  }
  function switchPrivacy(value: boolean) {
    cancelDrag(); setPanel(null); setAnchor(null); setCursor(null); setRectangles([]); setError(''); setMaskZoom(1); onPrivacyChange(value);
  }
  async function save() {
    if (saving || !rectangles.length || anchor) return;
    const operation = new AbortController(); controller.current = operation;
    setSaving(true); setError('');
    try { await onSave(rectangles, operation.signal); }
    catch (cause) { if (!operation.signal.aborted) setError(cause instanceof Error ? cause.message : '遮盖保存失败，请重试。'); }
    finally { if (!operation.signal.aborted) setSaving(false); }
  }

  const regionTool = onSelectRegion && !privacy && <button type="button" className="rv-region-tool" aria-pressed={selecting}
    title="拖动圈选要追问的区域" onClick={() => { setError(''); setPanel(selecting ? null : 'region'); viewport.current?.focus({ preventScroll: true }); }}>
    <CircleDashed size={17}/>圈选
  </button>;
  return <div className={embedded ? "rv-tools rv-embedded" : "rv-tools"} onKeyDown={event => { if (event.key === 'Escape') { cancelDrag(); setPanel(null); if (!privacy) setError(''); } }}>
    {!embedded && <div className="rv-toolbar" aria-label="基础阅片工具">
      <div className="rv-tool-group">
        <button type="button" aria-label="缩小影像" disabled={zoom <= 1 || saving} onClick={() => setZoom(Math.max(1, zoom - .5))}><ZoomOut size={18}/></button>
        <output aria-label="影像缩放比例">{Math.round(zoom * 100)}%</output>
        <button type="button" aria-label="放大影像" disabled={zoom >= 5 || saving} onClick={() => setZoom(Math.min(5, zoom + .5))}><ZoomIn size={18}/></button>
        <button type="button" onClick={() => fitView(true)} disabled={saving}><RotateCcw size={15}/>复位</button>
      </div>
      <div className="rv-tool-group">
        {regionTool}
        <button type="button" aria-pressed={!privacy && inverted} disabled={privacy || saving} onClick={() => onDisplayChange({ ...display, inverted: !inverted })}><Contrast size={15}/>反色</button>
        <button type="button" aria-pressed={privacy} disabled={saving} onClick={() => switchPrivacy(!privacy)}><ShieldCheck size={15}/>{privacy ? '退出遮盖' : '隐私遮盖'}</button>
      </div>
    </div>}
    {!embedded && !privacy && <div className="rv-adjustments">
      <label>亮度<input aria-label="阅片亮度" type="range" min="50" max="180" value={brightness} onChange={e => onDisplayChange({ ...display, brightness: Number(e.target.value) })}/><output>{brightness}%</output></label>
      <label>对比度<input aria-label="阅片对比度" type="range" min="50" max="200" value={contrast} onChange={e => onDisplayChange({ ...display, contrast: Number(e.target.value) })}/><output>{contrast}%</output></label>
    </div>}
    {privacy && <p className="rv-instruction">依次点击区域的左上角和右下角，可添加多处遮盖。保存将替换待上传图片；请保留必要的方向标记，勿遮挡待判读部位。</p>}
    <div ref={viewport} className={`rv-viewport${privacy ? ' rv-privacy' : selecting ? ' rv-selecting' : ''}`} tabIndex={0} role="region" aria-label={privacy ? '隐私遮盖画布，也可在下方输入区域坐标' : selecting ? '影像阅片区域，拖动圈选需要追问的位置' : '影像阅片区域，可拖动或使用方向键平移'}
      onKeyDown={e => { const offsets: Record<string, [number, number]> = { ArrowUp: [0, -60], ArrowDown: [0, 60], ArrowLeft: [-60, 0], ArrowRight: [60, 0] }; if (offsets[e.key]) { e.preventDefault(); viewport.current?.scrollBy(...offsets[e.key]); } }}
      onScroll={event => rememberPosition(event.currentTarget)}
      onPointerDown={startDrag} onPointerMove={updateDrag} onPointerUp={endDrag}
      onPointerCancel={e => { if (e.isPrimary) cancelDrag(); }} onLostPointerCapture={e => { if (e.isPrimary) cancelDrag(); }}>
      <div className="rv-scroll-plane" style={{ width: Math.max(size.width, width) + (embedded ? size.width : 0), height: Math.max(size.height, height) + (embedded ? size.height : 0) }}>
        <div ref={layer} className={embedded ? "rv-image-layer ru-preview" : "rv-image-layer"} style={{ width, height }} onPointerUp={finishSelection} onPointerMove={e => { if (privacy && anchor) setCursor(point(e)); }}>
          <img ref={source} src={image.data} draggable={false} alt="当前待上传的 X 光影像" style={{ filter: privacy ? 'none' : `brightness(${brightness}%) contrast(${contrast}%) invert(${inverted ? 1 : 0})` }}/>
          {mark && <div className="rv-region" style={{ left: mark.x * scale, top: mark.y * scale, width: mark.width * scale, height: mark.height * scale }}>
            {!outline && region && <span aria-label={`圈选区域 ${region.id}`}>{region.id}</span>}
          </div>}
          {privacy && <svg viewBox={`0 0 ${image.width} ${image.height}`} aria-hidden="true">{rectangles.map((rect, i) => <rect key={i} {...rect} fill="black" stroke="white" strokeWidth={1 / scale}/>)}{selection && <rect {...selection} fill="rgba(0,0,0,.65)" stroke="white" strokeDasharray={`${4 / scale}`} strokeWidth={1 / scale}/>}</svg>}
        </div>
      </div>
    </div>
    {embedded && <>
      <div className="rv-film-count">
        <span role="status">{selecting && !mark && !error ? '在影像上拖动圈选' : filmCount}</span>
        {onOpenConversation && <button type="button" className="rv-open-chat" onClick={onOpenConversation}>进入对话</button>}
      </div>
      <div className="rv-film-tools" role="group" aria-label="影像显示工具">
        {panel === 'zoom' && <div className="rv-film-panel" role="group" aria-label="缩放设置">
          <button type="button" aria-label="缩小影像" disabled={zoom <= 1} onClick={() => setZoom(Math.max(1, zoom - .25))}><ZoomOut size={16}/></button>
          <input type="range" aria-label="设置影像缩放" min={100} max={500} step={25} value={Math.round(zoom * 100)} onChange={event => setZoom(Number(event.target.value) / 100)}/>
          <button type="button" aria-label="放大影像" disabled={zoom >= 5} onClick={() => setZoom(Math.min(5, zoom + .25))}><ZoomIn size={16}/></button>
          <output aria-label="影像缩放比例">{Math.round(zoom * 100)}%</output>
        </div>}
        {panel === 'window' && <div className="rv-film-panel rv-film-window" role="group" aria-label="显示亮度与对比度">
          <label>亮度<input aria-label="阅片亮度" type="range" min={50} max={180} value={brightness} onChange={event => onDisplayChange({ ...display, brightness: Number(event.target.value) })}/><output>{brightness}%</output></label>
          <label>对比度<input aria-label="阅片对比度" type="range" min={50} max={200} value={contrast} onChange={event => onDisplayChange({ ...display, contrast: Number(event.target.value) })}/><output>{contrast}%</output></label>
          <div><button type="button" aria-pressed={inverted} onClick={() => onDisplayChange({ ...display, inverted: !inverted })}><Contrast size={15}/>反色</button>
          <button type="button" onClick={() => onDisplayChange({ ...defaultDisplay, zoom })}><RotateCcw size={14}/>重置调窗</button></div>
        </div>}
        <button type="button" aria-pressed={panel === null} title="拖动影像以平移" onClick={() => { setPanel(null); viewport.current?.focus(); }}><Hand size={17}/>平移</button>
        <button type="button" aria-expanded={panel === 'zoom'} onClick={() => setPanel(panel === 'zoom' ? null : 'zoom')}><ZoomIn size={17}/>缩放</button>
        <button type="button" aria-expanded={panel === 'window'} onClick={() => setPanel(panel === 'window' ? null : 'window')}><Sun size={17}/>调窗</button>
        {regionTool}
        <button type="button" title="使整幅影像适应窗口" onClick={() => { fitView(); setPanel(null); }}><Maximize size={17}/>适应</button>
      </div>
    </>}
    {privacy ? <div className="rv-privacy-actions">
      <details><summary>输入遮盖坐标（无需点选）</summary><div className="rv-coordinates">{(['x', 'y', 'width', 'height'] as const).map((key, i) => <label key={key}>{['左边距', '上边距', '宽度', '高度'][i]}<input type="number" min={0} max={key === 'x' || key === 'width' ? image.width : image.height} aria-label={`遮盖${['左边距', '上边距', '宽度', '高度'][i]}`} value={coordinates[key]} disabled={saving} onChange={e => setCoordinates(v => ({ ...v, [key]: e.target.value }))}/></label>)}<button type="button" disabled={saving} onClick={() => { const { x, y, width: w, height: h } = Object.fromEntries(Object.entries(coordinates).map(([k,v]) => [k, Number(v)])); if (!Object.values(coordinates).every(v => v.trim()) || w <= 0 || h <= 0) { setError('请填写有效的坐标及宽高。'); return; } addRectangle(redactionRect({ x,y }, { x: x+w,y: y+h }, image.width,image.height)); }}>添加区域</button></div><p>单位为当前图片像素，图片尺寸 {image.width} × {image.height}。</p></details>
      <div className="rv-save-row"><span role="status">已选 {rectangles.length} 处{anchor ? ' · 请点击第二个角点' : ''}</span><button type="button" disabled={saving || (!rectangles.length && !anchor)} onClick={() => { if (anchor) { setAnchor(null); setCursor(null); } else setRectangles(v => v.slice(0, -1)); }}><Undo2 size={15}/>撤销</button><button type="button" className="rv-save" disabled={saving || !rectangles.length || Boolean(anchor)} onClick={() => void save()}>{saving ? '正在保存…' : '保存遮盖'}</button></div>
      <p>遮盖在本机完成。保存后，工作台会用遮盖后的影像替换当前图片。要恢复原图，请重新载入原文件。</p>
    </div> : !embedded && <p className="rv-note"><Hand size={14}/>放大后可拖动、滚动或用方向键平移。显示调整仅用于预览，不改变模型输入。</p>}
    {error && (privacy || selecting) && <p className="rv-error" role="alert">{error}</p>}
  </div>;
}
