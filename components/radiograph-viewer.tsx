"use client";
/* eslint-disable @next/next/no-img-element -- The local image must never reach an image proxy. */
import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from 'react';
import { Contrast, Hand, Maximize, RotateCcw, ShieldCheck, Sun, Undo2, ZoomIn, ZoomOut } from 'lucide-react';
import { redactionRect, type ImagePoint, type RedactionRect } from '@/lib/image-redaction';
import './radiograph-viewer.css';

type Props = {
  image: { data: string; width: number; height: number };
  privacy: boolean;
  embedded?: boolean;
  filmCount?: string;
  onPrivacyChange: (value: boolean) => void;
  onSave: (rectangles: RedactionRect[], signal: AbortSignal) => Promise<void>;
};

export default function RadiographViewer({ image, privacy, onPrivacyChange, onSave, embedded = false, filmCount }: Props) {
  const viewport = useRef<HTMLDivElement>(null);
  const layer = useRef<HTMLDivElement>(null);
  const controller = useRef<AbortController | null>(null);
  const pan = useRef<{ x: number; y: number; left: number; top: number } | null>(null);
  const [size, setSize] = useState({ width: 600, height: 480 });
  const [panel, setPanel] = useState<'zoom' | 'window' | null>(null);
  const [zoom, setZoom] = useState(1);
  const [brightness, setBrightness] = useState(100);
  const [contrast, setContrast] = useState(100);
  const [inverted, setInverted] = useState(false);
  const [rectangles, setRectangles] = useState<RedactionRect[]>([]);
  const [anchor, setAnchor] = useState<ImagePoint | null>(null);
  const [cursor, setCursor] = useState<ImagePoint | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [coordinates, setCoordinates] = useState({ x: '0', y: '0', width: '100', height: '40' });
  const scale = Math.min(size.width / image.width, size.height / image.height) * zoom;
  const width = image.width * scale, height = image.height * scale;
  const selection = anchor && cursor ? redactionRect(anchor, cursor, image.width, image.height) : null;

  useEffect(() => {
    const element = viewport.current;
    if (!element) return;
    const observer = new ResizeObserver(() => setSize({ width: element.clientWidth, height: element.clientHeight }));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  useEffect(() => () => controller.current?.abort(), []);
  useLayoutEffect(() => {
    const element = viewport.current;
    if (element) { element.scrollLeft = (element.scrollWidth - element.clientWidth) / 2; element.scrollTop = (element.scrollHeight - element.clientHeight) / 2; }
  }, [zoom, size]);

  function point(event: PointerEvent): ImagePoint {
    const bounds = layer.current!.getBoundingClientRect();
    return { x: Math.max(0, Math.min(image.width, (event.clientX - bounds.left) / bounds.width * image.width)), y: Math.max(0, Math.min(image.height, (event.clientY - bounds.top) / bounds.height * image.height)) };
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
  function fitView() {
    setZoom(1);
    const element = viewport.current;
    if (element) {
      element.scrollLeft = (element.scrollWidth - element.clientWidth) / 2;
      element.scrollTop = (element.scrollHeight - element.clientHeight) / 2;
    }
  }
  function resetView() { fitView(); setBrightness(100); setContrast(100); setInverted(false); }
  function switchPrivacy(value: boolean) {
    setAnchor(null); setCursor(null); setRectangles([]); setError(''); resetView(); onPrivacyChange(value);
  }
  async function save() {
    if (saving || !rectangles.length || anchor) return;
    const operation = new AbortController(); controller.current = operation;
    setSaving(true); setError('');
    try { await onSave(rectangles, operation.signal); }
    catch (cause) { if (!operation.signal.aborted) setError(cause instanceof Error ? cause.message : '遮盖保存失败，请重试。'); }
    finally { if (!operation.signal.aborted) setSaving(false); }
  }

  return <div className={embedded ? "rv-tools rv-embedded" : "rv-tools"} onKeyDown={event => { if (event.key === 'Escape') setPanel(null); }}>
    {!embedded && <div className="rv-toolbar" aria-label="基础阅片工具">
      <div className="rv-tool-group">
        <button type="button" aria-label="缩小影像" disabled={zoom <= 1 || saving} onClick={() => setZoom(v => Math.max(1, v - .5))}><ZoomOut size={18}/></button>
        <output aria-label="影像缩放比例">{Math.round(zoom * 100)}%</output>
        <button type="button" aria-label="放大影像" disabled={zoom >= 5 || saving} onClick={() => setZoom(v => Math.min(5, v + .5))}><ZoomIn size={18}/></button>
        <button type="button" onClick={resetView} disabled={saving}><RotateCcw size={15}/>复位</button>
      </div>
      <div className="rv-tool-group">
        <button type="button" aria-pressed={inverted} disabled={privacy || saving} onClick={() => setInverted(v => !v)}><Contrast size={15}/>反色</button>
        <button type="button" aria-pressed={privacy} disabled={saving} onClick={() => switchPrivacy(!privacy)}><ShieldCheck size={15}/>{privacy ? '退出遮盖' : '隐私遮盖'}</button>
      </div>
    </div>}
    {!embedded && !privacy && <div className="rv-adjustments">
      <label>亮度<input aria-label="阅片亮度" type="range" min="50" max="180" value={brightness} onChange={e => setBrightness(Number(e.target.value))}/><output>{brightness}%</output></label>
      <label>对比度<input aria-label="阅片对比度" type="range" min="50" max="200" value={contrast} onChange={e => setContrast(Number(e.target.value))}/><output>{contrast}%</output></label>
    </div>}
    {privacy && <p className="rv-instruction">依次点击区域的左上角和右下角，可添加多处遮盖。保存将替换待上传图片；请保留必要的方向标记，勿遮挡待判读部位。</p>}
    <div ref={viewport} className={`rv-viewport${privacy ? ' rv-privacy' : ''}`} tabIndex={0} role="region" aria-label={privacy ? '隐私遮盖画布，也可在下方输入区域坐标' : '影像阅片区域，可拖动或使用方向键平移'}
      onKeyDown={e => { const offsets: Record<string, [number, number]> = { ArrowUp: [0, -60], ArrowDown: [0, 60], ArrowLeft: [-60, 0], ArrowRight: [60, 0] }; if (offsets[e.key]) { e.preventDefault(); viewport.current?.scrollBy(...offsets[e.key]); } }}
      onPointerDown={e => { if (privacy || e.button !== 0) return; e.preventDefault(); setPanel(null); pan.current = { x: e.clientX, y: e.clientY, left: viewport.current!.scrollLeft, top: viewport.current!.scrollTop }; e.currentTarget.setPointerCapture(e.pointerId); }}
      onPointerMove={e => { if (!pan.current || privacy) return; viewport.current!.scrollLeft = pan.current.left - (e.clientX - pan.current.x); viewport.current!.scrollTop = pan.current.top - (e.clientY - pan.current.y); }}
      onPointerUp={() => { pan.current = null; }} onPointerCancel={() => { pan.current = null; }}>
      <div className="rv-scroll-plane" style={{ width: Math.max(size.width, width) + (embedded ? size.width : 0), height: Math.max(size.height, height) + (embedded ? size.height : 0) }}>
        <div ref={layer} className={embedded ? "rv-image-layer ru-preview" : "rv-image-layer"} style={{ width, height }} onPointerUp={finishSelection} onPointerMove={e => { if (privacy && anchor) setCursor(point(e)); }}>
          <img src={image.data} draggable={false} alt="当前待上传的 X 光影像" style={{ filter: privacy ? 'none' : `brightness(${brightness}%) contrast(${contrast}%) invert(${inverted ? 1 : 0})` }}/>
          {privacy && <svg viewBox={`0 0 ${image.width} ${image.height}`} aria-hidden="true">{rectangles.map((rect, i) => <rect key={i} {...rect} fill="black" stroke="white" strokeWidth={1 / scale}/>)}{selection && <rect {...selection} fill="rgba(0,0,0,.65)" stroke="white" strokeDasharray={`${4 / scale}`} strokeWidth={1 / scale}/>}</svg>}
        </div>
      </div>
    </div>
    {embedded && <>
      <div className="rv-film-count">{filmCount}</div>
      <div className="rv-film-tools" role="group" aria-label="影像显示工具">
        {panel === 'zoom' && <div className="rv-film-panel" role="group" aria-label="缩放设置">
          <button type="button" aria-label="缩小影像" disabled={zoom <= 1} onClick={() => setZoom(v => Math.max(1, v - .25))}><ZoomOut size={16}/></button>
          <input type="range" aria-label="设置影像缩放" min={100} max={500} step={25} value={Math.round(zoom * 100)} onChange={event => setZoom(Number(event.target.value) / 100)}/>
          <button type="button" aria-label="放大影像" disabled={zoom >= 5} onClick={() => setZoom(v => Math.min(5, v + .25))}><ZoomIn size={16}/></button>
          <output aria-label="影像缩放比例">{Math.round(zoom * 100)}%</output>
        </div>}
        {panel === 'window' && <div className="rv-film-panel rv-film-window" role="group" aria-label="显示亮度与对比度">
          <label>亮度<input aria-label="阅片亮度" type="range" min={50} max={180} value={brightness} onChange={event => setBrightness(Number(event.target.value))}/><output>{brightness}%</output></label>
          <label>对比度<input aria-label="阅片对比度" type="range" min={50} max={200} value={contrast} onChange={event => setContrast(Number(event.target.value))}/><output>{contrast}%</output></label>
          <div><button type="button" aria-pressed={inverted} onClick={() => setInverted(v => !v)}><Contrast size={15}/>反色</button>
          <button type="button" onClick={() => { setBrightness(100); setContrast(100); setInverted(false); }}><RotateCcw size={14}/>重置调窗</button></div>
        </div>}
        <button type="button" aria-pressed={panel === null} title="拖动影像以平移" onClick={() => { setPanel(null); viewport.current?.focus(); }}><Hand size={17}/>平移</button>
        <button type="button" aria-expanded={panel === 'zoom'} onClick={() => setPanel(panel === 'zoom' ? null : 'zoom')}><ZoomIn size={17}/>缩放</button>
        <button type="button" aria-expanded={panel === 'window'} onClick={() => setPanel(panel === 'window' ? null : 'window')}><Sun size={17}/>调窗</button>
        <button type="button" title="使整幅影像适应窗口" onClick={() => { fitView(); setPanel(null); }}><Maximize size={17}/>适应</button>
      </div>
    </>}
    {privacy ? <div className="rv-privacy-actions">
      <details><summary>输入遮盖坐标（无需点选）</summary><div className="rv-coordinates">{(['x', 'y', 'width', 'height'] as const).map((key, i) => <label key={key}>{['左边距', '上边距', '宽度', '高度'][i]}<input type="number" min={0} max={key === 'x' || key === 'width' ? image.width : image.height} aria-label={`遮盖${['左边距', '上边距', '宽度', '高度'][i]}`} value={coordinates[key]} disabled={saving} onChange={e => setCoordinates(v => ({ ...v, [key]: e.target.value }))}/></label>)}<button type="button" disabled={saving} onClick={() => { const { x, y, width: w, height: h } = Object.fromEntries(Object.entries(coordinates).map(([k,v]) => [k, Number(v)])); if (!Object.values(coordinates).every(v => v.trim()) || w <= 0 || h <= 0) { setError('请填写有效的坐标及宽高。'); return; } addRectangle(redactionRect({ x,y }, { x: x+w,y: y+h }, image.width,image.height)); }}>添加区域</button></div><p>单位为当前图片像素，图片尺寸 {image.width} × {image.height}。</p></details>
      <div className="rv-save-row"><span role="status">已选 {rectangles.length} 处{anchor ? ' · 请点击第二个角点' : ''}</span><button type="button" disabled={saving || (!rectangles.length && !anchor)} onClick={() => { if (anchor) { setAnchor(null); setCursor(null); } else setRectangles(v => v.slice(0, -1)); }}><Undo2 size={15}/>撤销</button><button type="button" className="rv-save" disabled={saving || !rectangles.length || Boolean(anchor)} onClick={() => void save()}>{saving ? '正在保存…' : '保存遮盖'}</button></div>
      <p>仅在本机处理。保存后需重新确认授权并分析；已保存的遮盖不能撤销，重新载入原文件可重新处理。</p>
    </div> : !embedded && <p className="rv-note"><Hand size={14}/>放大后可拖动、滚动或用方向键平移。显示调整仅用于预览，不改变模型输入。</p>}
    {error && <p className="rv-error" role="alert">{error}</p>}
  </div>;
}
