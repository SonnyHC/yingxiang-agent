# v15 全部位普通 X 光：开发契约

2026-10-16 用户选择“所有部位普通 X 光平片，先做到部位全覆盖”。基线 d8b6359。总工二号已打开原 Sites 源码；保留现有网址、public 受众、模型配置。总工统一验收、提交和上线。共享目录不建新工作树、不 reset、不由开发者 commit/push/deploy。

## 范围与行为

全部普通平片部位都应有入口和对应复核流程，不只是改宣传文案。BODY_PARTS 固定为：胸部、四肢骨关节、脊柱、骨盆、腹部、头颅、颌面与鼻窦、颈部软组织、其他部位、部位不明。补齐胸廓骨（肋骨/胸骨）、锁骨/肩胛骨、手指/足趾、全脊柱等具体选项。其他部位允许用户填写具体部位；部位不明用于先核对，不得默认胸部。各类清单强调实际可见范围，不承诺通用模型能诊断所有图像。

排除牙科专用影像、乳腺摄影、透视、CT、MRI、DICOM 原文件；普通颌面骨平片与牙科专用影像明确区分。保留最多四图、格式/尺寸/字节/请求流限额、脱敏同意、无图文字整理、输入改变取消旧任务及清空旧结果、模型角色与人工复核边界。

有图请求先由支持图像的角色逐图核对类别、可读性、候选部位/具体部位/体位/侧别，再进入原分析。核对也可能出错，不称为验证。无法确认类别、不可读、缺少图像核对、ID 不完整必须停止。明确图像/所选部位冲突不能以 confirmed 绕过。普通片可读但部位识别不确定、或用户选“部位不明”，返回结构化确认状态，不生成报告。用户核实部位（必要时选择其他并填写）后重试；服务器仍重新核对类别与可读性。只在部位识别不确定时允许结合明确用户上下文作受限分析并保留局限。无图时不运行像素识别，部位不明需先填写/选择，所有文字结果继续声明未读取像素。追问也不能绕过未知部位和类别限制。

## 固定跨端契约

lib/contracts.ts 由后端拥有；保留现有结构，新增：

```ts
export type StudySelection = { bodyPart: string; anatomy: string; laterality: string };
export type StudyImageReview = {
  id: string; bodyPart: string; anatomy: string; projection: string; laterality: string;
  ordinaryRadiograph: boolean | null; readable: boolean | null;
  needsConfirmation: boolean; reason: string;
};
export type StudyReview = {
  status: 'needs_confirmation' | 'rejected'; reason: string;
  images: StudyImageReview[]; suggestedStudy?: StudySelection;
};
// AnalyzeInput 新增 studyConfirmed?: boolean（默认 false）；ChatInput 继承。
// HTTP 409: { error, code: 'STUDY_CONFIRMATION_REQUIRED', studyReview: StudyReview }
// HTTP 422: { error, code: 'IMAGE_NOT_SUPPORTED' | 'IMAGE_UNREADABLE' | 'STUDY_MISMATCH', studyReview: StudyReview }
```

前端只对 409 显示确认组件；422 展示逐图具体原因，没有强行继续按钮。确认组件允许编辑部位/具体部位/侧别，并保留未知体位，用户确认后按本次确认的 StudySelection 和逐图 projections 重发，不依赖 React 异步 setState 的旧 payload。新 payload studyConfirmed=true。改变任何检查信息/图片/文字后重置确认状态；在途响应和面板不得串到新输入。确认不能把部位不明当已知；其他部位必须填写具体部位。用户不确认不发后续分析。

初始选项为“部位不明”，提示可先上传核对或手动选择。单次有图调用可在用户已明确部位且逐图匹配时直接进入报告；有歧义必须 409。后端内部核对结果可使用严格内部 schema，但对外遵循以上形状。原来的 evidenceGate 继续覆盖初读/复核/追问实际接收图像，不能被本次核对替代。

lib/radiography.ts 保留原导出，增加上述组；RadiographyProfile 新增 allowCustomAnatomy?: boolean（仅其他部位 true）。未知组 anatomies 空数组，仅供核对，不能伪造胸部清单。其他部位使用通用可见结构和局限清单，并将用户具体部位作为不可信资料而非系统指令。known 组 anatomy 只允许枚举或不明。laterality 为 true 的组允许左侧/右侧/双侧/不明；false 组允许不适用/不明。其他与部位不明可设 true 以保留待确认侧别。

## 文件归属与交接

- 后端：lib/contracts.ts、lib/validation.ts、lib/agent.ts、新增核对辅助模块、lib/server.ts（如需）、app/api/analyze/route.ts、app/api/chat/route.ts、tests/agent.test.ts 及独立新核对测试/脚本。负责严格逐图核对、409/422、确认重试、未知/其他上下文、模型与工具提示、受限输出。不改共享 radiography/knowledge 或前端。
- 后端2号：lib/radiography.ts、lib/knowledge.ts、tests/radiography.test.ts、scripts/test-radiography.mjs、README.md。新增完整分类、开放其他解剖、对应清单/官方参考和配置测试。官方资料需查证；明确为项目设计清单而非指南原文。与后端一致：其他部位自由文本不能拼成可信系统命令。
- 前端：app/page.tsx、app/layout.tsx、app/workbench-v12.css。分类入口、其他输入、初始未知、409/422 集成、确认后精确 payload、取消/失效、导出帮助。保留桌面双栏独立滚动、浅色玻璃、交互动效，以及 WorkbenchMotion next/dynamic ssr:false。不改组件/lib。
- 前端2号：新增 components/study-review-panel.tsx/.css，必要时多图组件小改；不得改 page/lib。导出 default StudyReviewPanel，props 为 `{ review: StudyReview; selection: StudySelection; onConfirm: (selection: StudySelection, projections: {id:string;projection:string}[]) => void; onDismiss: () => void; disabled?: boolean }`。显示逐图模型核对及其不确定性；确认状态提供可编辑部位、具体部位、侧别和逐图体位；rejected 不提供确认；初始优先 suggestedStudy 否则 selection。不要自动提交、自动确认或猜测侧别。前端主页面负责将回调精准加入重试 payload。独立样式，不使底部操作栏膨胀。
- 总工：本约定、所有人完成后的整合修复、独立验收、全项目类型检查和一次生产构建、Git 与 Sites、线上验证。

各开发者自行做职责内有意义的测试和浏览器验证（适用时），不要并发跑全项目生产构建。前端需要本地 dev 时用 5173，其他人不要争用；前端2号若需组件预览用不同端口并在完成后关闭。不改 API Secrets、不用真实患者资料。输出放 outputs/all-regions-v15/，各自写 frontend-handoff.md、frontend2-handoff.md、backend-handoff.md、backend2-handoff.md 后最终答复停止。无需中途汇报或联系其他聊天；需要真实阻塞时一次性说明。总工等完成后审核，不频繁打断。

验收重点：十入口与所有普通部位兜底；头颅/颌面等无胸部回落；未知部位确认与其他自由输入；普通片与专用类型的拒绝；不可读与缺失图核对拒绝；多图不一致/ID 覆盖；确认不能绕过类别/可读性/明确冲突；确认重试及输入变更失效；无图标识；新范围追问/导出；1280x600 与窄屏操作可见性；最终 Workers 首页、构建、部署及非患者测试。
