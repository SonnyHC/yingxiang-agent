import DicomWorker from './dicom-worker?worker';
import { DICOM_ERRORS, MAX_DICOM_BYTES, type DecodedDicom, type DicomErrorCode, type DicomStudyHints } from './dicom';

export type RenderedDicom = {
  data: string; width: number; height: number; processedSize: number;
  sourceFormat: 'dicom'; studyHints: DicomStudyHints; processingNotes: string[];
};

export async function isDicomFile(file: File): Promise<boolean> {
  if (/\.(dcm|dicom)$/i.test(file.name) || file.type === 'application/dicom') return true;
  if (file.size < 132) return false;
  const marker = new Uint8Array(await file.slice(128,132).arrayBuffer());
  return marker[0] === 68 && marker[1] === 73 && marker[2] === 67 && marker[3] === 77;
}

export async function renderDicom(file: File, signal: AbortSignal): Promise<RenderedDicom> {
  signal.throwIfAborted();
  if (file.size > MAX_DICOM_BYTES) throw new Error(DICOM_ERRORS.size);
  if (!file.size) throw new Error(DICOM_ERRORS.format);
  if (typeof Worker === 'undefined') throw new Error('当前浏览器不支持本地 DICOM 解码，请更换浏览器或导出普通图片。');
  // FileReader permits cancelling the original-file read as well as the worker.
  const buffer = await new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader();
    const abort = () => { reader.abort(); reject(new DOMException('本地解码已取消', 'AbortError')); };
    const clean = () => signal.removeEventListener('abort', abort);
    reader.onload = () => { clean(); resolve(reader.result as ArrayBuffer); };
    reader.onerror = () => { clean(); reject(new Error(DICOM_ERRORS.format)); };
    reader.onabort = clean;
    signal.addEventListener('abort', abort, { once: true });
    reader.readAsArrayBuffer(file);
  });
  signal.throwIfAborted();
  const decoded = await new Promise<DecodedDicom>((resolve, reject) => {
    const worker = new DicomWorker();
    const clean = () => { clearTimeout(timer); signal.removeEventListener('abort', abort); worker.terminate(); };
    const abort = () => { clean(); reject(new DOMException('本地解码已取消', 'AbortError')); };
    const timer = setTimeout(() => { clean(); reject(new Error('DICOM 本地解码超时，已停止处理。')); }, 30_000);
    worker.onmessage = (event: MessageEvent<{ ok: boolean; result?: DecodedDicom; code?: DicomErrorCode }>) => {
      clean();
      if (event.data.ok && event.data.result) resolve(event.data.result);
      else reject(new Error(DICOM_ERRORS[event.data.code ?? 'format'] ?? DICOM_ERRORS.format));
    };
    worker.onerror = event => { event.preventDefault(); clean(); reject(new Error('DICOM 本地解码未能完成，请重新导出或更换浏览器。')); };
    signal.addEventListener('abort', abort, { once: true });
    try { worker.postMessage(buffer, [buffer]); } catch { clean(); reject(new Error(DICOM_ERRORS.format)); }
  });
  signal.throwIfAborted();
  const canvas = document.createElement('canvas');
  canvas.width = decoded.width; canvas.height = decoded.height;
  try {
    const context = canvas.getContext('2d');
    if (!context) throw new Error('当前浏览器无法重绘 DICOM 图片。');
    const pixels = context.createImageData(decoded.width, decoded.height);
    pixels.data.set(decoded.rgba); context.putImageData(pixels, 0, 0);
    const data = canvas.toDataURL('image/jpeg', 0.9);
    signal.throwIfAborted();
    if (!data.startsWith('data:image/jpeg;base64,')) throw new Error('DICOM 图片重绘失败。');
    const encoded = data.slice(data.indexOf(',') + 1);
    const processedSize = Math.floor(encoded.length * 3 / 4) - (encoded.endsWith('==') ? 2 : encoded.endsWith('=') ? 1 : 0);
    return { data, width: decoded.width, height: decoded.height, processedSize, sourceFormat: 'dicom', studyHints: decoded.studyHints, processingNotes: decoded.processingNotes };
  } finally { canvas.width = 0; canvas.height = 0; }
}
