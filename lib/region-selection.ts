import type { RedactionRect } from './image-redaction';

/** Bounds in the processed image's pixels. The preview stays in the client. */
export type ImageRegion = RedactionRect & {
  id: number;
  imageId: string;
  thumbnail: string;
};

export function normalizeRegion(rect: RedactionRect, image: { width: number; height: number }) {
  return {
    x: rect.x / image.width,
    y: rect.y / image.height,
    width: rect.width / image.width,
    height: rect.height / image.height,
  };
}

/** Crop the unfiltered source, independent of the viewport's zoom, pan or overlay. */
export function regionThumbnail(source: HTMLImageElement, rect: RedactionRect) {
  const canvas = document.createElement('canvas');
  const ratio = Math.min(1, 384 / Math.max(rect.width, rect.height));
  canvas.width = Math.max(1, Math.round(rect.width * ratio));
  canvas.height = Math.max(1, Math.round(rect.height * ratio));
  const context = canvas.getContext('2d');
  if (!context) throw new Error('请重试圈选。');
  context.drawImage(source, rect.x, rect.y, rect.width, rect.height, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', .92);
}
