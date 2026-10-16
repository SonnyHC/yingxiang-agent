/** Public, source-checked ordinary radiographs. These are inputs, never canned results.
 * Source/license and byte-level provenance: public/examples/SOURCES.md.
 */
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
  image?: { src: string; alt: string; filename: string };
  source?: { title: string; url: string; license: string; attribution: string };
};

export const EXAMPLE_CASES: readonly ExampleCase[] = [
  {
    id: "public-chest-pa",
    title: "胸部平片",
    description: "单张 PA 位影像，练习从图像开始核对。",
    bodyPart: "胸部", anatomy: "胸部", laterality: "不适用", projection: "PA（后前位）",
    clinicalContext: "公开胸部影像教学示例。这里不提供原始病史，症状、病程及既往影像均未填入。",
    observations: "",
    image: { src: "/examples/chest-pa.jpg", alt: "公开胸部 PA 位普通 X 光片", filename: "example-chest-pa.jpg" },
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
    clinicalContext: "公开膝关节影像教学示例。这里不提供原始病史，受伤经过、症状及既往影像均未填入。",
    observations: "",
    image: { src: "/examples/knee-lateral.jpg", alt: "公开右膝关节侧位普通 X 光片", filename: "example-knee-lateral.jpg" },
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
    clinicalContext: "公开儿童骨盆影像教学示例。这里不提供原始病史，症状、检查目的及既往影像均未填入。",
    observations: "",
    image: { src: "/examples/pelvis-ap.jpg", alt: "公开儿童骨盆正位普通 X 光片", filename: "example-pelvis-ap.jpg" },
    source: {
      title: "骨盆影像原始来源",
      url: "https://commons.wikimedia.org/wiki/File:X-ray_of_the_pelvis_of_a_22_months_old_male_-_anteroposterior.jpg",
      license: "CC0 1.0",
      attribution: "Mikael Häggström / Wikimedia Commons",
    },
  },
];
