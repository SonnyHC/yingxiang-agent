import type { AnalyzeInput, RadiographInput } from './contracts';
import { preparedImageHashes, type PublicExampleImageId } from './example-cases';
import { MAX_RADIOGRAPH_BYTES } from './radiography';

export type ExampleImageSource = { key: PublicExampleImageId; data: string };
type VisibleImage = RadiographInput & { exampleSource?: ExampleImageSource; redacted?: boolean };
const jpegPrefix = 'data:image/jpeg;base64,';

export async function loadPreparedImage(key: PublicExampleImageId, signal: AbortSignal) {
  if (!Object.hasOwn(preparedImageHashes, key)) throw new Error('请选择列表中的公开示例。');
  const response = await fetch('/examples/prepared/' + key + '.json', { signal });
  if (!response.ok) throw new Error('示例图片载入失败，请重新选择。');
  const asset = await response.json() as { data: string; width: number; height: number; originalSize: number; processedSize: number };
  if (typeof asset?.data !== 'string' || !asset.data.startsWith(jpegPrefix) ||
      !Number.isSafeInteger(asset.processedSize) || asset.processedSize <= 0 || asset.processedSize > MAX_RADIOGRAPH_BYTES ||
      asset.data.length !== jpegPrefix.length + 4 * Math.ceil(asset.processedSize / 3) ||
      ![asset.width, asset.height].every(size => Number.isSafeInteger(size) && size > 0 && size <= 2000)) {
    throw new Error('示例图片文件不完整，请重新载入。');
  }
  // In browsers without Web Crypto, send the displayed bytes inline.
  let exampleSource: ExampleImageSource | undefined;
  if (globalThis.crypto?.subtle) {
    const bytes = Uint8Array.from(atob(asset.data.slice(jpegPrefix.length)), c => c.charCodeAt(0));
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
    if (Array.from(hash, byte => byte.toString(16).padStart(2, '0')).join('') !== preparedImageHashes[key]) {
      throw new Error('示例图片版本不匹配，请刷新后重新载入。');
    }
    exampleSource = { key, data: asset.data };
  }
  return { data: asset.data, width: asset.width, height: asset.height, originalSize: asset.originalSize, processedSize: asset.processedSize, exampleSource };
}

export function serializeStudyRequest(input: AnalyzeInput, visible: readonly VisibleImage[], host: 'web' | 'desktop') {
  if (host === 'desktop' || !input.images?.length) return JSON.stringify(input);
  const images = input.images.map(view => {
    const item = visible.find(image => image.id === view.id);
    const source = item?.exampleSource;
    return item && !item.redacted && source && source.data === view.data && item.data === view.data
      ? { id: view.id, projection: view.projection, exampleId: source.key }
      : view;
  });
  return JSON.stringify({ ...input, images });
}
