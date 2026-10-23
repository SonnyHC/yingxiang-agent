export type ImagePoint = { x: number; y: number };
export type RedactionRect = ImagePoint & { width: number; height: number };
const clamp = (value: number, max: number) => Math.max(0, Math.min(max, value));

/** Coordinates always refer to the processed source pixels, never the CSS viewport. */
export function redactionRect(a: ImagePoint, b: ImagePoint, width: number, height: number): RedactionRect | null {
  if (![a.x, a.y, b.x, b.y, width, height].every(Number.isFinite) || width <= 0 || height <= 0) return null;
  const x = Math.floor(clamp(Math.min(a.x, b.x), width));
  const y = Math.floor(clamp(Math.min(a.y, b.y), height));
  const right = Math.ceil(clamp(Math.max(a.x, b.x), width));
  const bottom = Math.ceil(clamp(Math.max(a.y, b.y), height));
  return right > x && bottom > y ? { x, y, width: right - x, height: bottom - y } : null;
}

/** Paint before encoding. There is no recoverable overlay or original image in the result. */
export async function redactImage(data: string, width: number, height: number, rectangles: RedactionRect[], signal: AbortSignal) {
  if (!rectangles.length) throw new Error('请先选定需要遮盖的区域。');
  signal.throwIfAborted();
  const image = new Image();
  const canvas = document.createElement('canvas');
  try {
    await new Promise<void>((resolve, reject) => {
      const finish = (error?: Error) => {
        clearTimeout(timer); image.onload = null; image.onerror = null;
        signal.removeEventListener('abort', abort);
        if (error) reject(error); else resolve();
      };
      const abort = () => { image.src = ''; finish(new DOMException('遮盖已取消', 'AbortError')); };
      const timer = setTimeout(() => finish(new Error('读取图片超时，请重试。')), 30_000);
      image.onload = () => finish(); image.onerror = () => finish(new Error('无法读取待遮盖的图片。'));
      signal.addEventListener('abort', abort, { once: true }); image.src = data;
    });
    signal.throwIfAborted();
    if (image.naturalWidth !== width || image.naturalHeight !== height) throw new Error('影像尺寸已改变，请重新打开遮盖工具。');
    canvas.width = width; canvas.height = height;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('浏览器无法处理遮盖，请更换浏览器。');
    context.drawImage(image, 0, 0);
    context.fillStyle = '#000';
    for (const rectangle of rectangles) {
      const rect = redactionRect(rectangle, { x: rectangle.x + rectangle.width, y: rectangle.y + rectangle.height }, width, height);
      if (!rect) throw new Error('遮盖区域无效，请重新选择。');
      // A small outward margin covers resampling/edge antialiasing around text.
      context.fillRect(Math.max(0, rect.x - 2), Math.max(0, rect.y - 2), Math.min(width, rect.x + rect.width + 2) - Math.max(0, rect.x - 2), Math.min(height, rect.y + rect.height + 2) - Math.max(0, rect.y - 2));
    }
    const result = canvas.toDataURL('image/jpeg', 0.95);
    signal.throwIfAborted();
    if (!result.startsWith('data:image/jpeg;base64,')) throw new Error('遮盖保存失败，原图未提交。');
    const encoded = result.slice(result.indexOf(',') + 1);
    return { data: result, processedSize: Math.floor(encoded.length * 3 / 4) - (encoded.endsWith('==') ? 2 : encoded.endsWith('=') ? 1 : 0) };
  } finally { image.src = ''; canvas.width = 0; canvas.height = 0; }
}
