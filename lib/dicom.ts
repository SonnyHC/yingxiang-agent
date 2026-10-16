/** Bounded DICOM Part 10 reader for native, single-frame CR/DX display.
 * PS3.5 transfer syntax / PS3.3 C.7.6.3, C.11.2, C.8.11.3.
 * No patient text, private attributes, UIDs or file names leave this module.
 * This is a display conversion, not a diagnostic DICOM workstation. */
export const MAX_DICOM_BYTES = 64 * 1024 * 1024;
export const MAX_DICOM_PIXELS = 32 * 1024 * 1024;
export const MAX_DICOM_DIMENSION = 16384;
export const DICOM_MAX_EDGE = 2000;
export const DICOM_TRANSFER_SYNTAXES = ['1.2.840.10008.1.2', '1.2.840.10008.1.2.1', '1.2.840.10008.1.2.2'] as const;

export type DicomStudyHints = {
  source: 'dicom'; bodyPart?: string; anatomy?: string;
  laterality?: '左侧' | '右侧' | '双侧'; projection?: string;
};
export type DecodedDicom = {
  width: number; height: number; rgba: Uint8ClampedArray;
  studyHints: DicomStudyHints; processingNotes: string[];
};
export const DICOM_ERRORS = {
  format: 'DICOM 文件损坏或不是带 DICM 标记的 Part 10 文件，请重新导出。',
  size: 'DICOM 原文件超过 64 MiB，或解码尺寸超过本地内存限制。',
  syntax: '此 DICOM 传输语法尚不支持。仅支持原生未压缩隐式小端、显式小端或显式大端；请导出未压缩普通片。',
  modality: '仅支持普通 CR/DX 放射摄影。CT、MRI、乳腺、牙科专用、透视及其他类别不能导入。',
  frames: '暂不支持多帧 DICOM，请导出单帧普通 CR/DX 影像。',
  pixels: '暂不支持此像素编码。需要单通道 MONOCHROME1/2、8 或 16 位整数像素。',
  transform: '此 DICOM 的显示变换无效或尚不支持，请导出带有效窗宽窗位的普通片。',
  limits: 'DICOM 数据结构过于复杂，已停止本地解码。',
} as const;
export type DicomErrorCode = keyof typeof DICOM_ERRORS;
export class DicomError extends Error {
  constructor(public readonly code: DicomErrorCode) { super(DICOM_ERRORS[code]); this.name = 'DicomError'; }
}
function fail(code: DicomErrorCode): never { throw new DicomError(code); }

type Element = { tag: number; vr: string; start: number; length: number; end: number; firstItem?: Map<number, Element> };
const LONG_VR = new Set(['OB', 'OD', 'OF', 'OL', 'OV', 'OW', 'SQ', 'UC', 'UR', 'UT', 'UN']);
const VALID_VR = new Set(['AE','AS','AT','CS','DA','DS','DT','FL','FD','IS','LO','LT','PN','SH','SL','SS','ST','SV','TM','UI','UL','US','UV',...LONG_VR]);
const SEQUENCES = new Set([0x00283000, 0x00283010, 0x20500010]);
const TAGS = new Set([
  0x00020002,0x00020010,0x00080016,0x00080060,0x00080068,
  0x00180015,0x00185101,0x00200060,0x00200062,
  0x00280002,0x00280004,0x00280008,0x00280010,0x00280011,
  0x00280100,0x00280101,0x00280102,0x00280103,0x00280120,0x00280121,
  0x00281050,0x00281051,0x00281052,0x00281053,0x00281056,
  0x00283000,0x00283010,0x00283002,0x00283006,0x00280301,
  0x20500010,0x20500020,0x7fe00010,
]);
const UNDEFINED = 0xffffffff;

class Reader {
  view: DataView;
  little = true;
  explicit = true;
  count = 0;
  constructor(readonly bytes: Uint8Array) { this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength); }
  check(at: number, length: number, limit = this.bytes.length) {
    if (!Number.isSafeInteger(at + length) || at < 0 || length < 0 || at + length > limit) fail('format');
  }
  tag(at: number) { this.check(at, 4); return this.view.getUint16(at, this.little) * 65536 + this.view.getUint16(at + 2, this.little); }
  element(at: number, limit: number): Element {
    if (++this.count > 100000) fail('limits');
    this.check(at, 8, limit);
    const tag = this.tag(at);
    let vr = '', start = at + 8, length: number;
    if (this.explicit && Math.floor(tag / 65536) !== 0xfffe) {
      vr = String.fromCharCode(this.bytes[at + 4], this.bytes[at + 5]);
      if (!VALID_VR.has(vr)) fail('format');
      if (LONG_VR.has(vr)) {
        this.check(at, 12, limit);
        if (this.view.getUint16(at + 6, this.little) !== 0) fail('format');
        start = at + 12; length = this.view.getUint32(at + 8, this.little);
      } else length = this.view.getUint16(at + 6, this.little);
    } else length = this.view.getUint32(at + 4, this.little);
    if (length !== UNDEFINED) { if (length % 2) fail('format'); this.check(start, length, limit); }
    return { tag, vr, start, length, end: start + length };
  }
  dataset(at: number, limit: number, depth: number, delimited = false, retain = true): { end: number; values: Map<number, Element> } {
    if (depth > 16) fail('limits');
    const values = new Map<number, Element>();
    while (at < limit) {
      const el = this.element(at, limit);
      if (el.tag === 0xfffee00d) {
        if (!delimited || el.length !== 0) fail('format');
        return { end: el.end, values };
      }
      if (Math.floor(el.tag / 65536) === 0xfffe) fail('format');
      if (el.tag === 0x7fe00010 && el.length === UNDEFINED) fail('syntax');
      if (el.length === UNDEFINED || el.vr === 'SQ' || (!this.explicit && SEQUENCES.has(el.tag))) {
        const seq = this.sequence(el, limit, depth + 1, retain && el.tag === 0x00283010);
        el.end = seq.end; el.firstItem = seq.firstItem;
      }
      if (retain && TAGS.has(el.tag)) {
        if (values.has(el.tag)) fail('format');
        values.set(el.tag, el);
      }
      at = el.end;
    }
    if (at !== limit || delimited) fail('format');
    return { end: at, values };
  }
  sequence(el: Element, outerLimit: number, depth: number, retain: boolean): { end: number; firstItem?: Map<number, Element> } {
    if (depth > 16) fail('limits');
    const limit = el.length === UNDEFINED ? outerLimit : el.end;
    let at = el.start, firstItem: Map<number, Element> | undefined, items = 0;
    while (at < limit) {
      const item = this.element(at, limit);
      if (item.tag === 0xfffee0dd) {
        if (el.length !== UNDEFINED || item.length !== 0) fail('format');
        return { end: item.end, firstItem };
      }
      if (item.tag !== 0xfffee000) fail('format');
      if (item.length === UNDEFINED || (retain && items === 0)) {
        const parsed = this.dataset(item.start, item.length === UNDEFINED ? limit : item.end, depth + 1, item.length === UNDEFINED, retain && items === 0);
        at = parsed.end;
        if (retain && items === 0) firstItem = parsed.values;
      } else at = item.end;
      items++;
    }
    if (at !== limit || el.length === UNDEFINED) fail('format');
    return { end: at, firstItem };
  }
  text(values: Map<number, Element>, tag: number, max = 128): string {
    const el = values.get(tag);
    if (!el) return '';
    if (el.length > max || el.length === UNDEFINED) fail('format');
    let value = '';
    for (let i = el.start; i < el.end; i++) value += String.fromCharCode(this.bytes[i]);
    return value.replace(/[\x00 ]+$/g, '').trim();
  }
  ushort(values: Map<number, Element>, tag: number): number {
    const el = values.get(tag);
    if (!el || el.length !== 2) fail('pixels');
    return this.view.getUint16(el.start, this.little);
  }
}

// Closed exact-code mapping: arbitrary descriptions and identifiers are never returned.
const ANATOMY_HINTS: Record<string, [string, string]> = {
  CHEST: ['胸部','胸部'], ABDOMEN: ['腹部','腹部'], PELVIS: ['骨盆','骨盆'], SKULL: ['头颅','颅骨'],
  CSPINE: ['脊柱','颈椎'], TSPINE: ['脊柱','胸椎'], LSPINE: ['脊柱','腰椎'], SPINE: ['脊柱','全脊柱'],
  SHOULDER: ['四肢骨关节','肩关节'], CLAVICLE: ['四肢骨关节','锁骨'], SCAPULA: ['四肢骨关节','肩胛骨'],
  RIB: ['四肢骨关节','肋骨'], STERNUM: ['四肢骨关节','胸骨'], HUMERUS: ['四肢骨关节','肱骨'],
  ELBOW: ['四肢骨关节','肘关节'], FOREARM: ['四肢骨关节','前臂'], WRIST: ['四肢骨关节','腕关节'],
  HAND: ['四肢骨关节','手'], FINGER: ['四肢骨关节','手指'], HIP: ['四肢骨关节','髋关节'],
  FEMUR: ['四肢骨关节','股骨'], KNEE: ['四肢骨关节','膝关节'], LEG: ['四肢骨关节','小腿'],
  ANKLE: ['四肢骨关节','踝关节'], FOOT: ['四肢骨关节','足'], TOE: ['四肢骨关节','足趾'],
  SINUS: ['颌面与鼻窦','鼻窦'], NASAL: ['颌面与鼻窦','鼻骨'], MANDIBLE: ['颌面与鼻窦','下颌骨'],
};
function hints(reader: Reader, values: Map<number, Element>): DicomStudyHints {
  const result: DicomStudyHints = { source: 'dicom' };
  const body = reader.text(values, 0x00180015, 32);
  if (Object.hasOwn(ANATOMY_HINTS, body)) [result.bodyPart, result.anatomy] = ANATOMY_HINTS[body];
  const imageSide = reader.text(values, 0x00200062, 16), studySide = reader.text(values, 0x00200060, 16);
  const side = imageSide && studySide && imageSide !== studySide ? '' : imageSide || studySide;
  if (side === 'L') result.laterality = '左侧';
  if (side === 'R') result.laterality = '右侧';
  if (side === 'B') result.laterality = '双侧';
  const projection = reader.text(values, 0x00185101, 32);
  if (projection === 'AP' || projection === 'PA') result.projection = projection;
  if (['LL','RL','LATERAL'].includes(projection)) result.projection = '侧位';
  return result;
}
function decimal(reader: Reader, values: Map<number, Element>, tag: number): number | undefined {
  if (!values.has(tag)) return undefined;
  const text = reader.text(values, tag, 1024).split('\\')[0].trim();
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(text)) fail('transform');
  const number = Number(text);
  if (!Number.isFinite(number)) fail('transform');
  return number;
}
export function dicomWindow(value: number, center: number, width: number, kind = 'LINEAR'): number {
  if (!Number.isFinite(center) || !Number.isFinite(width) || width < (kind === 'LINEAR' ? 1 : Number.MIN_VALUE)) fail('transform');
  if (kind === 'SIGMOID') return 255 / (1 + Math.exp(-4 * (value - center) / width));
  if (kind === 'LINEAR_EXACT') return Math.max(0, Math.min(255, ((value - center) / width + 0.5) * 255));
  if (kind !== 'LINEAR') fail('transform');
  if (value <= center - 0.5 - (width - 1) / 2) return 0;
  if (value > center - 0.5 + (width - 1) / 2) return 255;
  return ((value - (center - 0.5)) / (width - 1) + 0.5) * 255;
}

export function decodeDicom(buffer: ArrayBuffer): DecodedDicom {
  if (buffer.byteLength > MAX_DICOM_BYTES) fail('size');
  const reader = new Reader(new Uint8Array(buffer));
  if (buffer.byteLength < 144 || String.fromCharCode(...reader.bytes.subarray(128,132)) !== 'DICM') fail('format');
  const meta = new Map<number, Element>();
  let at = 132;
  while (at + 4 <= buffer.byteLength && reader.view.getUint16(at, true) === 2) {
    const el = reader.element(at, buffer.byteLength);
    if (el.length === UNDEFINED || meta.has(el.tag)) fail('format');
    meta.set(el.tag, el); at = el.end;
  }
  const transfer = reader.text(meta, 0x00020010);
  if (!(DICOM_TRANSFER_SYNTAXES as readonly string[]).includes(transfer)) fail('syntax');
  reader.explicit = transfer !== DICOM_TRANSFER_SYNTAXES[0];
  reader.little = transfer !== DICOM_TRANSFER_SYNTAXES[2];
  const values = reader.dataset(at, buffer.byteLength, 0).values;
  const sop = reader.text(values, 0x00080016), metaSop = reader.text(meta, 0x00020002);
  const modality = reader.text(values, 0x00080060);
  // Only CR and DX For Presentation. For Processing lacks a reliable display pipeline.
  if (sop !== metaSop || !((sop === '1.2.840.10008.5.1.4.1.1.1' && modality === 'CR') || (sop === '1.2.840.10008.5.1.4.1.1.1.1' && modality === 'DX'))) fail('modality');
  const body = reader.text(values, 0x00180015, 32);
  if (['BREAST','TOOTH','TEETH','DENTAL'].includes(body)) fail('modality');
  const intent = reader.text(values, 0x00080068, 32);
  if (intent && intent !== 'FOR PRESENTATION') fail('transform');
  const frames = reader.text(values, 0x00280008, 16);
  if (frames && !/^\+?0*1$/.test(frames)) fail('frames');
  const rows = reader.ushort(values, 0x00280010), cols = reader.ushort(values, 0x00280011);
  if (rows < 1 || cols < 1 || rows > MAX_DICOM_DIMENSION || cols > MAX_DICOM_DIMENSION || rows * cols > MAX_DICOM_PIXELS) fail('size');
  const bits = reader.ushort(values, 0x00280100), stored = reader.ushort(values, 0x00280101), high = reader.ushort(values, 0x00280102), signed = reader.ushort(values, 0x00280103);
  const photo = reader.text(values, 0x00280004, 32);
  if (![8,16].includes(bits) || stored < 1 || stored > bits || high !== stored - 1 || ![0,1].includes(signed) || reader.ushort(values, 0x00280002) !== 1 || !['MONOCHROME1','MONOCHROME2'].includes(photo)) fail('pixels');
  const pixels = values.get(0x7fe00010), pixelBytes = rows * cols * bits / 8;
  if (!pixels || pixels.length !== pixelBytes + (pixelBytes % 2) || (bits === 16 && pixels.vr && pixels.vr !== 'OW')) fail('pixels');
  if (values.has(0x00283000) || values.has(0x20500010)) fail('transform');
  const shape = reader.text(values, 0x20500020, 32);
  if (shape && shape !== (photo === 'MONOCHROME1' ? 'INVERSE' : 'IDENTITY')) fail('transform');
  if (values.has(0x00281053) !== values.has(0x00281052)) fail('transform');
  const slope = decimal(reader, values, 0x00281053) ?? 1, intercept = decimal(reader, values, 0x00281052) ?? 0;
  if (slope === 0 || Math.abs(slope) > 1e12 || Math.abs(intercept) > 1e15) fail('transform');
  const center = decimal(reader, values, 0x00281050), width = decimal(reader, values, 0x00281051);
  if ((center === undefined) !== (width === undefined)) fail('transform');
  const kind = reader.text(values, 0x00281056, 32) || 'LINEAR';
  if (!['LINEAR', 'LINEAR_EXACT', 'SIGMOID'].includes(kind)) fail('transform');
  const mask = 2 ** stored - 1, sign = 2 ** (stored - 1);
  const raw = (index: number) => {
    const byteIndex = pixels.vr === 'OW' && !reader.little ? index ^ 1 : index;
    const encoded = bits === 8 ? reader.bytes[pixels.start + byteIndex] : reader.view.getUint16(pixels.start + index * 2, reader.little);
    const value = encoded & mask;
    return signed && value >= sign ? value - 2 ** stored : value;
  };
  const padEl = values.get(0x00280120), rangeEl = values.get(0x00280121);
  if (rangeEl && !padEl) fail('pixels');
  const paddingValue = (el: Element) => { if (el.length !== 2) fail('pixels'); return signed ? reader.view.getInt16(el.start, reader.little) : reader.view.getUint16(el.start, reader.little); };
  const pad = padEl ? paddingValue(padEl) : undefined, padLimit = rangeEl ? paddingValue(rangeEl) : pad;
  const isPadding = (value: number) => pad !== undefined && value >= Math.min(pad, padLimit!) && value <= Math.max(pad, padLimit!);
  let transform: (value: number) => number;
  const notes = ['DICOM 仅在本机解码并重绘为 JPEG；像素方向保持原存储顺序，未自动翻转或旋转。', '部位、侧别和体位标签仅作提示，仍需核对；烧录在像素中的身份文字不会自动去除。'];
  if (center !== undefined && width !== undefined) {
    dicomWindow(center, center, width, kind);
    transform = value => dicomWindow(value, center, width, kind);
    notes.push('使用文件的第一组窗宽窗位显示；其他窗设置未叠加。');
  } else if (values.has(0x00283010)) {
    const lut = values.get(0x00283010)!.firstItem, descriptor = lut?.get(0x00283002), data = lut?.get(0x00283006);
    if (!descriptor || descriptor.length !== 6 || !data) fail('transform');
    const count = reader.view.getUint16(descriptor.start, reader.little) || 65536;
    const minPossible = (signed ? -sign : 0) * slope + intercept, maxPossible = (signed ? sign - 1 : mask) * slope + intercept;
    const signedLut = descriptor.vr === 'SS' || (!descriptor.vr && Math.min(minPossible,maxPossible) < 0);
    const first = signedLut ? reader.view.getInt16(descriptor.start + 2, reader.little) : reader.view.getUint16(descriptor.start + 2, reader.little);
    const depth = reader.view.getUint16(descriptor.start + 4, reader.little);
    // PS3.3 C.8.11.3.1.5 specializes DX VOI LUTs to 10–16 stored bits
    // in 16-bit words. CR retains the general C.11.2 rule of 8 or 16 bits.
    const dxLut = sop === '1.2.840.10008.5.1.4.1.1.1.1';
    if (dxLut ? depth < 10 || depth > 16 : ![8,16].includes(depth)) fail('transform');
    const words = data.length === count * 2;
    if (!words && (dxLut || !(depth === 8 && data.length === count + count % 2))) fail('transform');
    const maximum = 2 ** depth - 1;
    const entries = new Uint16Array(count);
    for (let i = 0; i < count; i++) {
      // Packed OW bytes follow word endianness, including odd-entry padding.
      const packedOffset = data.vr === 'OW' && !reader.little ? (i ^ 1) : i;
      const value = words ? reader.view.getUint16(data.start + i * 2, reader.little) : reader.bytes[data.start + packedOffset];
      if (value > maximum) fail('transform');
      entries[i] = value;
    }
    transform = value => entries[Math.min(count - 1, Math.max(0, Math.floor(value - first)))] * 255 / maximum;
    notes.push('使用文件的第一项 VOI LUT 显示。');
  } else {
    let min = Infinity, max = -Infinity;
    for (let i = 0; i < rows * cols; i++) { const value = raw(i); if (!isPadding(value)) { const scaled = value * slope + intercept; min = Math.min(min, scaled); max = Math.max(max, scaled); } }
    if (!Number.isFinite(min) || !Number.isFinite(max)) fail('pixels');
    transform = value => max === min ? 127 : (value - min) * 255 / (max - min);
    notes.push('文件没有窗宽窗位或 VOI LUT；使用非填充像素范围显示，需人工核对显示效果。');
  }
  const scale = Math.min(1, DICOM_MAX_EDGE / Math.max(rows,cols));
  const outWidth = Math.max(1, Math.round(cols * scale)), outHeight = Math.max(1, Math.round(rows * scale));
  const rgba = new Uint8ClampedArray(outWidth * outHeight * 4);
  // Area averaging keeps source pixel order and bounds output memory to 16 MB.
  for (let y = 0; y < outHeight; y++) {
    const y0 = Math.floor(y * rows / outHeight), y1 = Math.max(y0 + 1, Math.floor((y + 1) * rows / outHeight));
    for (let x = 0; x < outWidth; x++) {
      const x0 = Math.floor(x * cols / outWidth), x1 = Math.max(x0 + 1, Math.floor((x + 1) * cols / outWidth));
      let sum = 0, samples = 0;
      for (let sy = y0; sy < y1; sy++) for (let sx = x0; sx < x1; sx++) {
        const value = raw(sy * cols + sx);
        const shown = isPadding(value) ? 0 : Math.max(0, Math.min(255, transform(value * slope + intercept)));
        sum += isPadding(value) ? 0 : photo === 'MONOCHROME1' ? 255 - shown : shown; samples++;
      }
      const p = (y * outWidth + x) * 4, gray = Math.round(sum / samples);
      rgba[p] = rgba[p+1] = rgba[p+2] = gray; rgba[p+3] = 255;
    }
  }
  return { width: outWidth, height: outHeight, rgba, studyHints: hints(reader, values), processingNotes: notes };
}
