/** Public, source-checked ordinary radiographs. These are inputs, never canned results.
 * Source/license and byte-level provenance: public/examples/SOURCES.md.
 */
export const preparedImageHashes = {
  'chest-pa-cde06d41ce83': 'cde06d41ce83100a80a28227d930b18779ef9428325087afcbc4b98156cdc8ae',
  'knee-lateral-faa2cc4af357': 'faa2cc4af35767df64ac32b0c0570d023dfb99caf940897d983bd0ac9e247118',
  'pelvis-ap-326652779cea': '326652779ceaa84efb0dc08527904d96a2cdeb058545a94de5b13b4ec6aa7c81',
} as const;
export type PublicExampleImageId = keyof typeof preparedImageHashes;

export type ExampleCase = {
  id: string;
  title: string;
  description: string;
  bodyPart: string;
  anatomy: string;
  laterality: string;
  projection: string;
  clinicalContext: string;
  observations: string;
  image?: { src: string; alt: string; filename: string; preparedId: PublicExampleImageId };
  source?: { title: string; url: string; license: string; attribution: string };
};

export const EXAMPLE_CASES: readonly ExampleCase[] = [
  {
    id: "public-chest-pa",
    title: "胸部平片",
    description: "单张 PA 位影像，练习从图像开始核对。",
    bodyPart: "胸部", anatomy: "胸部", laterality: "不适用", projection: "PA（后前位）",
    clinicalContext: "【公开影像资料】胸部后前位（PA）X 线片 1 张。\n【模拟病史】患者因咳嗽 1 周到呼吸科门诊就诊。起初为干咳，近 2 天咳少量白痰，夜间咳嗽较重。",
    observations: "",
    image: { src: "/examples/chest-pa.jpg", alt: "公开胸部 PA 位普通 X 光片", filename: "example-chest-pa.jpg", preparedId: "chest-pa-cde06d41ce83" },
    source: {
      title: "胸部影像原始来源",
      url: "https://commons.wikimedia.org/wiki/File:Normal_posteroanterior_(PA)_chest_radiograph_(X-ray).jpg",
      license: "CC0 1.0",
      attribution: "Mikael Häggström / Wikimedia Commons",
    },
  },
  {
    id: "public-knee-lateral",
    title: "膝关节平片",
    description: "右膝侧位影像，体验骨关节的逐项复核。",
    bodyPart: "四肢骨关节", anatomy: "膝关节", laterality: "右侧", projection: "侧位",
    clinicalContext: "【公开影像资料】右膝关节侧位 X 线片 1 张。\n【模拟病史】患者因右膝疼痛 1 天到骨科门诊就诊。昨天下楼时踩空扭伤右膝，伤后仍能行走，屈膝和下楼时疼痛加重。",
    observations: "",
    image: { src: "/examples/knee-lateral.jpg", alt: "公开右膝关节侧位普通 X 光片", filename: "example-knee-lateral.jpg", preparedId: "knee-lateral-faa2cc4af357" },
    source: {
      title: "膝关节影像原始来源",
      url: "https://commons.wikimedia.org/wiki/File:X-ray_of_a_normal_knee_by_lateral_projection.jpg",
      license: "CC0 1.0",
      attribution: "Mikael Häggström / Wikimedia Commons",
    },
  },
  {
    id: "public-pelvis-ap",
    title: "骨盆平片",
    description: "儿童骨盆正位影像，核对实际可见范围。",
    bodyPart: "骨盆", anatomy: "骨盆", laterality: "不适用", projection: "正位",
    clinicalContext: "【公开影像资料】22 月龄男童，骨盆前后位（AP）X 线片 1 张。\n【模拟病史】家长因孩子间歇性跛行 1 周带他到小儿骨科就诊。家长回忆，孩子走久后跛行更明显，近期没有发热，也没有明显外伤。",
    observations: "",
    image: { src: "/examples/pelvis-ap.jpg", alt: "公开儿童骨盆正位普通 X 光片", filename: "example-pelvis-ap.jpg", preparedId: "pelvis-ap-326652779cea" },
    source: {
      title: "骨盆影像原始来源",
      url: "https://commons.wikimedia.org/wiki/File:X-ray_of_the_pelvis_of_a_22_months_old_male_-_anteroposterior.jpg",
      license: "CC0 1.0",
      attribution: "Mikael Häggström / Wikimedia Commons",
    },
  },
];
