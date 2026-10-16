# 多部位普通 X 光工作台：实现与交接约定

用户授权：2026-10-16。总工统一验收、Git 提交和部署；各开发者完成开发及自测后停止，不自行提交、推送或发布。不要改他人负责的文件，也不要重置共享工作区。当前基线 f0b1ea1，Sites 源码已由总工打开。

## 范围

产品名称：多部位 X 光辅助阅片 Agent（短品牌仍为阅片搭子）。首批普通 X 线摄影分为胸部、四肢骨关节、脊柱、骨盆、腹部。排除 CT、MRI、乳腺摄影、牙科专用影像、透视及 DICOM 原文件。保持科研/教学及医师辅助复核定位，不宣称经过临床准确率验证。

同一次检查最多 4 张图片，支持 PNG/JPEG/WebP；单图原文件不超过 8 MiB，处理后所有图片总字节不超过 8 MiB，保留服务端 12,000,000 字节请求上限。前端沿用最长边 2000 像素的本地处理并明确处理尺寸。无图时允许整理人工观察，但必须明确未读取像素。检查部位、具体部位、左右侧、体位不明必须如实保留；不能猜测左右。

## 固定数据契约

- 保留 AnalyzeInput 现有字段与旧 imageData 单图兼容。新增 anatomy?: string、laterality?: string、images?: Array<{ id: string; data: string; projection: string }>。
- images 是新界面唯一图像字段；有图时不同时发送 imageData。两种图像字段同时有值时拒绝，避免重复或歧义。没有图可以省略 images。
- bodyPart 值为胸部、四肢骨关节、脊柱、骨盆、腹部；anatomy 是选定组的具体部位；laterality 值为左侧、右侧、双侧、不适用、不明。未提供新字段的旧请求保持胸部语义。
- projection 保留为检查整体体位说明；每张 images 的 projection 优先描述对应视图。id 使用 image-1 等本地生成 ID，不把文件名当作患者资料发送。输出 Analysis/Report 结构兼容；追问必须携带同一检查的全部图像和部位元数据。
- 输入变更、图片删除/新增、部位/侧别/体位变化均使旧结果及追问失效，取消在途旧请求，避免混用病例。

## 共享部位模块（后端 2 号拥有）

lib/radiography.ts 导出：

```ts
export const BODY_PARTS = ['胸部', '四肢骨关节', '脊柱', '骨盆', '腹部'] as const;
export type BodyPart = typeof BODY_PARTS[number];
export const LATERALITY_OPTIONS = ['左侧', '右侧', '双侧', '不适用', '不明'] as const;
export const MAX_RADIOGRAPH_IMAGES = 4;
export const MAX_RADIOGRAPH_BYTES = 8 * 1024 * 1024;
export type RadiographyProfile = {
  label: string; anatomies: readonly string[]; projections: readonly string[];
  laterality: boolean; inputQuality: readonly string[];
  regions: readonly string[]; reportFocus: readonly string[];
};
export const RADIOGRAPHY_PROFILES: Record<BodyPart, RadiographyProfile>;
export function getRadiographyProfile(bodyPart: string): RadiographyProfile | undefined;
```

胸部 anatomy 为胸部；四肢至少包括肩关节、肱骨、肘关节、前臂、腕关节、手、髋关节、股骨、膝关节、小腿、踝关节、足；脊柱包括颈椎、胸椎、腰椎、骶尾椎；骨盆、腹部各自同名。projection 各组提供合适普通摄影选项并包含体位不明。单张视图不能代替未提供的视图。

lib/knowledge.ts 保留现有导出及无参胸部兼容，增加 reviewChecklist(bodyPart = '胸部', anatomy?: string)、executeTool(name, args, context?: {bodyPart: string; anatomy?: string})、referencesForBodyPart(bodyPart: string)。后端将可信请求上下文传给工具，不能让模型工具参数悄悄改检查部位。清单注明项目设计；资料必须与所选部位相关。

## 多图组件（前端 2 号拥有）

components/radiograph-uploader.tsx 导出：

```ts
export type UploadedRadiograph = {
  id: string; data: string; name: string; width: number; height: number;
  originalSize: number; processedSize: number; projection: string;
};
export default function RadiographUploader(props: {
  value: UploadedRadiograph[];
  onChange: (next: UploadedRadiograph[]) => void;
  projections: readonly string[];
  disabled?: boolean;
  onError: (message: string) => void;
  onProcessingChange?: (processing: boolean) => void;
}): React.ReactNode;
```

组件拥有文件选择、拖放、多图缩略图/切换、逐图体位、删除、预览/放大及处理错误，保留清晰影像显示。CSS 独立为 components/radiograph-uploader.css 并作用域限定，不编辑 app/page.tsx 或全局样式。使用共享限额导出；异步处理不能在清空/替换后恢复旧图；不可因批次中坏文件静默丢弃已选图；错误必须可见。不新增依赖。

## 文件所有权

- 前端：app/page.tsx、app/layout.tsx、app/workbench-v12.css、必要现有动效 hook；集成新组件和部位控件，调整帮助、导出、状态、结果失效及追问，保留浅色玻璃和双栏独立滚动；不编辑组件或 lib。
- 前端 2 号：components/radiograph-uploader.tsx、components/radiograph-uploader.css；独立多图组件及自测。
- 后端：lib/contracts.ts、lib/validation.ts、lib/agent.ts、lib/server.ts（如需）、app/api/analyze/route.ts、app/api/chat/route.ts、tests/agent.test.ts；兼容、输入校验、全部图片传递、部位匹配拒绝和工具分流，相关自动测试。
- 后端 2 号：lib/radiography.ts、lib/knowledge.ts、tests/radiography.test.ts、scripts/test-radiography.mjs、README.md；部位配置、复核资料、独立测试及项目说明。可查阅官方医学影像资料，但不得伪称清单经过验证。
- 总工：本约定、最终整合修复、完成后的独立验收、构建、Git、Sites 发布。

## 交接与验收

各开发者完成后在 outputs/multiregion-v14/ 写自己的完成说明（文件、已跑检查、边界、已知问题），在本聊天最终答复中给出路径，然后停止。总工通过等待状态读取完成，不要求中途汇报。不进行真实患者上传，不修改 API Secrets，不启用新存储，不改当前发布网址与受众。

验收涵盖五类部位分流、部位不符/非普通摄影拒绝、单图兼容、2–4 图在初读/复核/追问的完整传递、数量/总字节/格式校验、文字输入真实性、结果失效、桌面/窄屏布局、构建和部署后的实际页面。模拟测试仅证明流程，不能当作真实影像判读性能验证。
