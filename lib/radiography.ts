/** Shared options for ordinary radiographs. These are project review prompts,
 * not acquisition protocols, automated quality measurements, or validated criteria. */
export const BODY_PARTS = ['胸部', '四肢骨关节', '脊柱', '骨盆', '腹部'] as const;
export type BodyPart = typeof BODY_PARTS[number];

export const LATERALITY_OPTIONS = ['左侧', '右侧', '双侧', '不适用', '不明'] as const;
export const MAX_RADIOGRAPH_IMAGES = 4;
export const MAX_RADIOGRAPH_BYTES = 8 * 1024 * 1024;

export type RadiographyProfile = {
  label: string;
  anatomies: readonly string[];
  projections: readonly string[];
  laterality: boolean;
  inputQuality: readonly string[];
  regions: readonly string[];
  reportFocus: readonly string[];
};

export const RADIOGRAPHY_PROFILES: Record<BodyPart, RadiographyProfile> = {
  胸部: {
    label: '胸部',
    anatomies: ['胸部'],
    projections: ['PA（后前位）', 'AP（前后位）', '侧位', '体位不明'],
    laterality: false,
    inputQuality: [
      '核对图像部位、方向标记及已知体位；不依据画面朝向猜测左右。',
      '逐图核对覆盖范围、旋转、吸气程度、曝光及运动伪影；不能判断时明确记录。',
      '核对本次提供的视图、临床问题与既往片；投照差异可能影响心影及肺野外观。',
    ],
    regions: ['气道与纵隔', '心影', '肺野与肺门', '胸膜与膈肌', '骨与软组织', '装置及外部伪影'],
    reportFocus: [
      '按实际可见范围描述异常的位置、形态与分布，将观察和可能解释分开。',
      '心影、肺野及胸膜判断需保留体位、吸气和覆盖限制；不推定缺失视图正常。',
      '可疑高风险线索、装置位置疑问及不确定所见交由医师优先复核。',
    ],
  },
  四肢骨关节: {
    label: '四肢骨关节',
    anatomies: ['肩关节', '肱骨', '肘关节', '前臂', '腕关节', '手', '髋关节', '股骨', '膝关节', '小腿', '踝关节', '足'],
    projections: ['正位', '侧位', '斜位', '轴位', '体位不明'],
    laterality: true,
    inputQuality: [
      '核对具体骨或关节、侧别和方向标记；侧别不明时保留不明。',
      '逐图核对骨与关节覆盖范围、投照角度、曝光、重叠及运动伪影。',
      '记录已提供的正位、侧位或其他视图；单张视图不能代替未提供的视图。',
      '结合已提供的受伤部位、症状、年龄及既往手术资料；缺失资料不得猜测。',
    ],
    regions: ['骨皮质与骨小梁', '骨与关节对位', '关节间隙及关节面', '软组织', '生长板（如适用）', '内固定物及外部伪影（如有）'],
    reportFocus: [
      '描述可见异常的具体骨、节段、侧别和与关节的关系；不能定位时说明限制。',
      '可疑骨折线、移位或关节对位异常须保留不确定性；不臆测隐匿骨折或损伤时间。',
      '软组织、骨髓及部分细微骨折无法仅凭普通 X 光充分评估；是否进一步检查由医师决定。',
    ],
  },
  脊柱: {
    label: '脊柱',
    anatomies: ['颈椎', '胸椎', '腰椎', '骶尾椎'],
    projections: ['正位', '侧位', '斜位', '张口位（颈椎）', '体位不明'],
    laterality: false,
    inputQuality: [
      '核对脊柱节段、方向及实际覆盖；无法可靠编号时不猜测椎体序号。',
      '逐图核对投照体位、旋转、骨性重叠、曝光和运动伪影。',
      '记录缺失或显示不清的节段与视图；不推定未显示的交界区域正常。',
      '结合已知外伤、症状及手术史；所列体位用于记录已有影像，不作为体位操作建议。',
    ],
    regions: ['椎体与终板', '脊柱排列', '椎间隙', '后方骨性结构（可见范围）', '椎旁软组织（可见范围）', '内固定物及外部伪影（如有）'],
    reportFocus: [
      '按可可靠定位的节段描述排列、椎体形态和可见骨性改变，不生成未经测量的数值。',
      '体位和重叠可限制对位及椎体高度判断；不能凭单张普通片确认稳定性或排除损伤。',
      '普通 X 光不能充分显示脊髓、神经及韧带；相关症状和疑问交由医师结合其他资料复核。',
    ],
  },
  骨盆: {
    label: '骨盆',
    anatomies: ['骨盆'],
    projections: ['正位', '斜位', '入口位', '出口位', '体位不明'],
    laterality: false,
    inputQuality: [
      '核对骨盆覆盖、方向标记和已知体位；不要将局部髋关节片当作完整骨盆片。',
      '逐图核对旋转、骨性重叠、曝光及运动伪影；对称性判断需考虑投照因素。',
      '记录已提供视图及缺失范围；结合已知外伤与手术史。',
    ],
    regions: ['骨盆环', '骶髂关节与耻骨联合', '髋臼与髋关节（覆盖范围内）', '近端股骨（覆盖范围内）', '软组织及内固定物（如有）'],
    reportFocus: [
      '描述可见骨皮质连续性、骨盆环及关节对位，保留重叠和旋转造成的不确定性。',
      '仅描述覆盖范围内的髋臼、骶骨和近端股骨；细微或隐匿损伤不能仅凭普通片排除。',
      '不凭单幅影像判定骨盆稳定性；可疑损伤及不能解释的所见由医师复核。',
    ],
  },
  腹部: {
    label: '腹部',
    anatomies: ['腹部'],
    projections: ['卧位', '立位', '侧卧位', '体位不明'],
    laterality: false,
    inputQuality: [
      '核对方向标记、卧位或立位等已知体位；体位不明时保留不明。',
      '逐图核对腹部及膈下实际覆盖范围、曝光、运动伪影和外部物品。',
      '记录所提供的视图及缺失区域；结合已知症状、手术史和器械信息。',
    ],
    regions: ['肠气分布与肠袢形态', '液平及膈下气体（体位与覆盖允许时）', '软组织轮廓（可见范围）', '钙化及不透射线异物', '骨性结构', '管线及外部伪影（如有）'],
    reportFocus: [
      '描述实际可见的气体分布、肠袢和异常致密影，不将某一征象直接等同于病因。',
      '液平与膈下气体评估受体位、覆盖及图像质量限制；未显示不能补写为未见异常。',
      '普通腹片对许多腹痛病因存在局限，不能仅凭阴性片排除梗阻、穿孔等急症；交由医师结合临床判断。',
    ],
  },
};

export function getRadiographyProfile(bodyPart: string): RadiographyProfile | undefined {
  // An explicit membership check also excludes inherited object keys such as __proto__.
  return (BODY_PARTS as readonly string[]).includes(bodyPart)
    ? RADIOGRAPHY_PROFILES[bodyPart as BodyPart]
    : undefined;
}
