import chest from '../public/examples/prepared/chest-pa-cde06d41ce83.json';
import knee from '../public/examples/prepared/knee-lateral-faa2cc4af357.json';
import pelvis from '../public/examples/prepared/pelvis-ap-326652779cea.json';
import type { PublicExampleImageId } from './example-cases';
import { MAX_RADIOGRAPH_IMAGES } from './radiography';

// Imported only by web API routes. The same versioned files are served to the viewer.
const images: Record<PublicExampleImageId, { data: string }> = {
  'chest-pa-cde06d41ce83': chest,
  'knee-lateral-faa2cc4af357': knee,
  'pelvis-ap-326652779cea': pelvis,
};

export function resolvePublicExamples(value: unknown): unknown {
  if (!value || typeof value !== 'object' || !('images' in value) || !Array.isArray(value.images)) return value;
  if (value.images.length > MAX_RADIOGRAPH_IMAGES) throw new Error(`同次检查最多 ${MAX_RADIOGRAPH_IMAGES} 张影像。`);
  return { ...value, images: value.images.map(view => {
    if (!view || typeof view !== 'object' || !Object.hasOwn(view, 'exampleId')) return view;
    const { exampleId, ...rest } = view;
    if (typeof exampleId !== 'string' || !Object.hasOwn(images, exampleId) || Object.hasOwn(rest, 'data')) {
      throw new Error('公开示例引用无效，请重新选择影像。');
    }
    // Keep every other field so normal strict validation rejects unsupported metadata.
    return { ...rest, data: images[exampleId as PublicExampleImageId].data };
  }) };
}
