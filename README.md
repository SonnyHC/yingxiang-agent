# 多部位 X 光辅助阅片 Agent

面向影像医师的普通 X 线摄影教学与辅助复核原型：“阅片搭子”。最新版本保留全部普通平片部位入口，新增上传后的自动部位核对、真实阶段进度、普通摄影 DICOM 本地转换与三个公开影像示例。

## 检查范围与输入

| 检查部位 | 具体部位 | 已有影像的体位记录示例 |
|---|---|---|
| 胸部 | 胸部 | PA、AP、侧位 |
| 四肢骨关节（含胸廓骨） | 肩关节、锁骨、肩胛骨、肋骨、胸骨、肱骨、肘关节、前臂、腕关节、手、手指、髋关节、股骨、膝关节、小腿、踝关节、足、足趾 | 正位、侧位、斜位、轴位 |
| 脊柱 | 颈椎、胸椎、腰椎、骶尾椎、全脊柱 | 正位、侧位、斜位、颈椎张口位 |
| 骨盆 | 骨盆 | 正位、斜位、入口位、出口位 |
| 腹部 | 腹部 | 卧位、立位、侧卧位 |
| 头颅 | 头颅、颅骨 | 正位、侧位、轴位 |
| 颌面与鼻窦 | 颌面骨、鼻骨、鼻窦、下颌骨、上颌骨、颧骨、颧弓、眼眶、颞下颌关节 | 正位、侧位、斜位、轴位、华氏位、柯氏位 |
| 颈部软组织 | 颈部软组织 | 正位、侧位 |
| 其他部位 | 必须填写具体部位，例如胸锁关节、跟骨、全长下肢；采用通用可见结构与局限清单 | 正位、侧位、斜位、轴位 |
| 自动识别 | 上传后核对部位；可靠且一致时继续，不确定时请使用者核实 | 自动识别或人工更正 |

界面默认自动识别部位与体位，不要求上传者先选择投照体位。无法可靠识别的值在内部仍保留未知，不能默认成 PA/AP；需要时请使用者核实。这些选项用于记录已提供影像，不是针对每个具体部位的投照方案。具体部位、左右侧、体位未知时保留未知，不能由画面朝向猜测左右；单张视图不能代替未提供的视图。四肢骨关节、颌面与鼻窦、其他部位及部位不明保留左侧/右侧/双侧/不明；其余分组使用不适用/不明。胸廓骨纳入骨关节流程以保留侧别，不把局部肋骨或胸骨片当作完整胸片。

同一次检查最多上传 4 张 PNG/JPEG/WebP 图片或支持的普通摄影 DICOM。普通图片单张原文件不超过 8 MiB；DICOM 单文件上限为 64 MiB。浏览器处理后全部 JPEG 的解码总字节仍不超过 8 MiB。浏览器将最长边限制为 2000 像素并展示处理尺寸；服务端请求体上限为 12,000,000 字节。处理后的普通图片不等同于原始诊断影像。

DICOM 首版支持单帧 CR/DX 灰度影像及三种原生未压缩传输语法（Implicit VR Little Endian、Explicit VR Little Endian、Explicit VR Big Endian）。文件在可终止的浏览器 Worker 中解码、窗变换并重绘为 JPEG；只提交转换后的像素，不发送原 DICOM 或患者元数据。压缩传输语法、多帧及未实现的成像类型会明确拒绝。范围不包括 CT、MRI、乳腺摄影、牙科专用影像或透视。普通颌面骨平片可进入对应流程；牙科全景、口内牙片、牙科头影测量等专用影像不能借此入口进入。多图应来自同一次检查、同一所选部位；发现非普通摄影、不可读或明确部位冲突时停止，用户确认不能绕过。只提供文字时可以整理人工观察，必须明确未读取图像像素；文字输入的部位不明须先填写或选择明确部位。

API 保留原 `AnalyzeInput` 字段与旧 `imageData` 单图兼容，支持 `anatomy?: string`、`laterality?: string`、`images?: Array<{ id: string; data: string; projection: string }>`，以及默认 false 的 `studyConfirmed?: boolean`。新界面有图时仅发送 `images`，不同时发送 `imageData`；两种图像字段同时有值时拒绝。旧调用显式选择胸部时仍保留胸部语义；缺失或未知部位不得默认解释为胸部。`projection` 记录整体体位，每张图的 `projection` 记录对应视图；图像 ID 使用本地生成的 `image-1` 等标识，不发送文件名。

初始选项为“自动识别”，对应内部未知部位及 `autoDetectStudy=true`。有图时先逐图核对类别、可读性、候选部位/具体部位/体位/侧别；支持、可读、部位可靠且各图一致时，服务端使用核对后的检查上下文继续，不强制增加一次确认。模型核对也可能出错。仍有歧义时返回 `STUDY_CONFIRMATION_REQUIRED` 及 `studyReview`，不生成报告；JSON 接口使用 HTTP 409，流式接口使用明确的 error 终态事件。界面提供逐图核对信息；用户明确部位后，使用确认后的选择和逐图体位重发，`studyConfirmed=true`。服务器仍重新核对类别、可读性与明确冲突。只有部位识别不确定时，才可结合明确的用户上下文作受限分析并保留局限。

HTTP 422 使用 `IMAGE_NOT_SUPPORTED`、`IMAGE_UNREADABLE` 或 `STUDY_MISMATCH` 区分拒绝原因，并返回逐图说明；界面不提供强行继续按钮。缺少核对结果、图像 ID 覆盖不完整或类别/可读性无法确认时停止。确认不会把部位不明变成已知，也不会为其他部位自动生成具体名称。

追问沿用同一次检查的全部图片和部位元数据，不能绕过未知部位及影像类别限制；实际接收图像的模型角色受 `REVIEW_IMAGE_INPUT` 配置约束。输入文字、图片、部位、侧别或体位变更后，旧确认、结果和追问失效，并取消在途旧请求，需重新提交。类别与部位核对不能替代初读、复核和追问各自的图像接收证据检查。

## 模型如何协作

可配置一个或两个模型角色。不同角色可以使用不同供应商的 API，也可以使用同一供应商。调用两次同一个模型不能称为两个独立模型的验证。

双角色流程：影像和文字 → 支持图像的角色逐图核对（有歧义时先取得用户确认）→ 初读模型提取质量限制与所见 → 复核模型读取原图（可关闭）和初读候选 → 调用复核清单及静态资料索引 → 生成草稿并列出一致点、分歧和未解决问题 → 使用者编辑、复核、导出。

第二阶段会看到第一阶段输出，属于有上下文的复核，不是盲法独立判读。仅接收文字时会标明未进行第二次图像复核。模型意见相同不构成真实性或临床准确性的证明。

首页保留启动动画，点击 START 后在首页弹窗登录，验证成功才进入工作区；没有注册入口。进入后上传获授权且已脱敏的普通 X 光片，或加载一个公开影像示例，补充已知资料并确认授权后，使用输入栏底部唯一的主要按钮提交。部位可自动识别，也可手动指定。服务端调用配置的模型并验证返回结构；阶段失败会明确报错。模型未配置时不能提交判读。

首页新增三个公开影像输入示例，显示原始来源、许可及署名；完整记录见 [示例来源](public/examples/SOURCES.md)。选择示例只载入输入，不自动勾选授权、不预置诊断，也不生成固定模型回复；仍需实际提交后运行真实模型。原有三个虚构文本案例及固定回复只保留为内部回归夹具，不作为模型失败的替代结果。

提供临床信息补充、影像预览、分项所见、依据与不确定性、追问、人工复核、PDF 报告及完整记录 TXT 导出。DICOM 支持范围如上；当前无病灶检测器、分割模型、自动测量或临床准确率结论。

结果区提供“判读结果、报告草稿、追问讨论”三个页签。关键待核实问题合并到判读结果；模型名称、执行步骤及初读/复核原文保留在默认收起的详情中。TXT 导出仍包含当前编辑草稿与完整过程记录。

报告草稿按“影像所见、诊断意见 / 提示、局限与待核实”分栏编辑，窄屏纵向排列。仅按模型明确提供的段落标题拆分；旧格式或未识别文字完整保留在所见栏，不自行补写阴性结论。修改任一栏会撤销人工复核勾选。PDF 包含当前编辑内容、检查资料、核实事项、分析边界、参考资料和复核状态；生成过程在浏览器本地执行，字体由本站提供。中文可搜索及复制，长文自动分页；典型 PDF 约 6 MiB。导出期间资料变更会阻止旧文件下载，字体不支持的字符会明确报错并可改用 TXT。PDF 不是 DICOM SR，也不是正式医师签署报告。

放大预览内提供 100%–500% 缩放、拖动/方向键平移、反色、亮度和对比度调整及复位。显示调整只改变预览，不改变模型输入，不宣称是原始 DICOM 窗宽窗位或测量工具。

上传前可打开“隐私遮盖”，依次点选矩形两角或输入像素坐标，多区域遮盖可逐步撤销。保存前可退出取消；保存后黑色区域已写入新的 JPEG 像素，并替换缩略图、预览、初读、复核和追问共用的图片数据。原始磁盘文件不改动，应用没有恢复已保存遮盖的按钮。编辑遮盖会取消在途分析、清空旧结果并撤销授权，需再次确认后提交。关闭、失败或过期的保存不会恢复旧图片。遮盖范围由使用者核实，不包含 OCR 自动检测，不能保证自动脱敏；不得遮掉判读所需区域或方向标记。

后端将复核动作与未解决问题确定性合并到最终核实清单，只去除完全相同的内容，保留问题主题，不依赖模型自行合并。措辞不同的相似问题仍可能分别保留，以免误删不同问题。

模型默认采用专业简洁的表达：摘要约两句话，报告草稿以 200–350 字为目标，追问直接回答当前问题。同类限制合并，避免逐模型叙述和反复复述。篇幅是提示词目标，不是硬截断；复杂病例的重要异常、依据和不确定性仍须完整保留。实际输出长度与内容质量需要真实调用检查。

## 配置方式

打开此站点的 Sites 设置 → Environment variables。API 密钥启用 Secret，其余为普通配置。保存后重新部署，站点才会应用新设置。不要将密钥发到聊天或填写在公开网页。

### 方案一：先使用一个 DeepSeek API

| 名称 | 填写内容 |
|---|---|
| `MODEL_PIPELINE` | `single`，默认值 |
| `DEEPSEEK_API_KEY` | DeepSeek API 密钥

### 当前选用：Qwen3.8-Max 初读 + DeepSeek 图像复核与推理


| 名称 | 填写内容 |
|---|---|
| `MODEL_PIPELINE` | `dual` |
| `VISION_PROVIDER` | `qwen` |
| `VISION_MODEL` | `qwen3.8-max`，需要账号和地域实际支持 |
| `VISION_API_KEY` | 阿里云百炼对应地域密钥，Secret |
| `VISION_BASE_URL` | `https://dashscope.aliyuncs.com/compatible-mode/v1` 或百炼控制台的官方业务空间地址 |
| `REVIEW_PROVIDER` | `deepseek` |
| `REVIEW_MODEL` | `deepseek-flash` |
| `REVIEW_API_KEY` | DeepSeek 密钥，Secret |
| `REVIEW_BASE_URL` | `https://api.deepseek.com` |
| `REVIEW_IMAGE_INPUT` | `true`：第二模型也读取原图；`false`：只复核文字 |
| `REVIEW_THINKING` | `true`：启用复核模型的思考模式；对外仅呈现结论和简洁依据 |


供应商支持 `deepseek`、`qwen`。角色密钥缺省时，仅会回退到同一供应商的 `DEEPSEEK_API_KEY` 或 `DASHSCOPE_API_KEY`，不会把一家密钥转交给另一家。初读模型必须支持图像；复核关闭图像输入时才可使用纯文字模型。未接入任意第三方中转域名。

若选择 Qwen 作为复核角色，请使用 `REVIEW_THINKING=false`：本原型强制完成指定工具调用，Qwen 的思考模式与该参数组合不兼容；配置检查会拒绝这个组合。DeepSeek 复核支持 `REVIEW_THINKING=true`。

`/api/status` 登录后仅返回角色、模型名、资料接收方和配置是否齐全，不返回密钥或端点。“配置齐全”不表示已验证账号额度、权限或模型连通性。真实接入仍需使用授权脱敏教学材料完成端到端测试。

两阶段会增加请求、费用和等待时间，工具调用与追问也会增加请求。页面显示服务端实际报告的处理阶段、模型名及已用时间，不使用估算百分比。配置状态与本次调用结果分别展示；只有完成相应模型响应和结构校验后才标记该阶段完成。取消操作中止客户端流，并通知服务端中止出站调用、释放本实例并发占位。费用按各供应商规则计，本原型不估算或保证固定成本。

`POST /api/analyze` 保留既有 JSON 响应；指定 `Accept: application/x-ndjson` 后逐行发送 `progress`、`result` 或 `error` 事件。阶段失败、拒绝或断流不会替换为成功报告。流式响应发送头后，错误以事件表达，不能仅根据 HTTP 200 判定成功。

## 开发与检查

```sh
npm run dev
node scripts/test-agent.mjs
node scripts/test-agent-worker.mjs
node scripts/test-radiography.mjs
node scripts/test-workbench-tools.mjs
npx tsc --noEmit
```

新增工具测试覆盖草稿原文保留、遮盖坐标边界和中文 PDF 分页。启用本地预览并配置 `.dev.vars` 后，可运行 `node scripts/test-workbench-tools-browser.mjs` 做端到端验收；需安装 Chrome 和 Playwright（或用 `PLAYWRIGHT_MODULE` 指向已有 Playwright 模块）。脚本只在本机签发测试会话，使用合成图片和模拟模型响应，检查导出、遮盖像素、分析/追问请求和移动端布局，不调用真实模型。产物写入 Git 忽略的 `outputs/workbench-tools`。

`lib/radiography.ts` 提供前后端共用的十类部位、体位、侧别与图像限额。只有其他部位设置 `allowCustomAnatomy: true`；它和部位不明的 `anatomies` 均为空数组，已知组仅接受枚举具体部位或不明。`lib/knowledge.ts` 保留 `REFERENCES` 胸部索引和显式 `reviewChecklist('胸部')` 调用；v15 中无参 `reviewChecklist()` 或缺少上下文的 `executeTool()` 返回部位不明错误及空判读项，不再默认胸部。新流程调用 `reviewChecklist(bodyPart, anatomy)`、`referencesForBodyPart(bodyPart)`，并将已校验请求上下文传入 `executeTool(name, args, { bodyPart, anatomy })`。

工具参数和查询主题不能改换检查部位；不支持的部位、部位不明或不匹配的具体部位不回退到胸片清单。其他部位的自由文本仅放入 `anatomy` 数据字段，并附 `anatomySource` 不可信来源说明，不能插入系统指令或固定清单文字。后端负责其长度和请求校验。空白或未知标签不能代替具体部位；通用清单不宣称具有该部位的专门诊断能力。

独立部位测试覆盖十类配置、九类可复核流程分流、未知禁止生成报告、其他部位自由输入与指令隔离、旧显式胸部调用、部位参数越权、资料范围及跨请求数据隔离。它们是软件行为测试，不证明模型实际看对了影像。最终验收还需检查逐图核对的 409/422、确认重试、初读/复核/追问的多图传递、错误输入拒绝、界面确认与结果失效、构建和发布后页面；真实影像性能需要另行设计并执行验证。

本地密钥放在 Git 忽略的 `.dev.vars`；`.env.example` 仅含无密钥示例。Sites 构建和发布遵循插件流程，保留 `.openai/hosting.json` 的原 Site ID 和原有访问权限。

## 数据和访问边界

选择文件后先在浏览器本地预览和处理，确认提交后才将材料发送至本站服务端和已配置的模型供应商。双模型模式可能将同一材料交给两个供应商。本站应用不持久保存病例、影像或对话；供应商按各自政策处理请求。仅使用获授权、已脱敏的教学材料。浏览器重绘去除文件元数据，像素内身份文字需使用本地遮盖工具并人工核实；临床文字也需由使用者去除身份信息。

首页和静态资源可公开访问；工作区及 `/api/status`、`/api/analyze`、`/api/chat` 均由服务端校验登录。直接访问工作区也会回到首页登录，接口未登录返回 401；缺少认证配置时关闭访问。没有注册、找回密码或账户管理入口。密钥和登录校验配置不进入浏览器或报告。公开访问、接口连通、软件测试和临床有效性必须分别核验。

### 单账号登录配置

本地运行 `npm run auth:setup`，按提示输入账号、密码（均不回显），写入被 Git 忽略的 `.dev.vars` 并保留原有模型配置，然后重启 `npm run dev`。仅保存随机盐的 PBKDF2-SHA256 密码校验值，不保存明文密码；会话使用随机密钥签名，8 小时到期，浏览器通过 HttpOnly、SameSite=Lax cookie 保存；HTTPS 下附加 Secure。修改账号、密码校验值或会话密钥都会使旧会话失效。工作区右上角可退出登录，刷新和新标签页在有效期内可继续使用。

运行时必须同时提供 `APP_LOGIN_USERNAME`、`APP_LOGIN_PASSWORD_HASH`、`APP_SESSION_SECRET`。密码校验值格式为 `pbkdf2-sha256$100000$<16字节盐的十六进制>$<32字节校验值的十六进制>`，会话密钥是随机 32 字节的十六进制。后两项在 Sites 中必须配置为 Secret；生产环境使用独立密钥，通过受控环境设置填入，不提交到代码库。本地预览不会更新现有公开域名，公开站点需要另行授权发布并核验。

登录失败提示不区分账号或密码错误；每个 Worker 实例内对同一 IP 的连续尝试限制为 15 分钟内 5 次，成功会清空该 IP 的失败计数。这是实例内尽力限流，不是跨实例全局防护。退出清除当前浏览器的 cookie，服务端签名会话没有独立的撤销数据库；若需使所有已签发会话失效，应轮换会话密钥。

`npm run test:auth` 运行离线认证与访问边界回归；`npx tsc --noEmit` 和 `npm run build` 检查类型及构建。以上软件检查不会调用真实模型。

## 参考与后续方向

本次独立实现接口适配与协作页面，借鉴产品交互和模块化设计；未复制阿福品牌或素材，未集成或运行下列项目的模型权重。比较见 [研究与实现记录](RESEARCH.md)。

- [MedRAX](https://github.com/bowang-lab/MedRAX)：胸片 Agent 的模块化工具设计。框架许可证不自动覆盖各工具及模型权重。
- [OHIF](https://github.com/OHIF/Viewers)：专业影像工作台设计。当前普通图片预览并非 OHIF，不能替代医学影像阅片器。
- [DeepSeek 图像输入](https://api-docs.deepseek.com/guides/vision/)、[工具调用](https://api-docs.deepseek.com/guides/tool_calls/)、[思考模式](https://api-docs.deepseek.com/guides/thinking_mode/)。
- [Qwen3.8-Max 模型说明](https://www.alibabacloud.com/help/en/model-studio/qwen3-8-max)、[阿里云百炼兼容接口与地域](https://help.aliyun.com/zh/model-studio/qwen-api-via-openai-chat-completions/)、[视觉接口](https://help.aliyun.com/zh/model-studio/qwen-vl-compatible-with-openai)。
- [ACR / RSNA 胸片介绍](https://www.radiologyinfo.org/en/info/chestrad)、[骨骼普通摄影](https://www.radiologyinfo.org/en/info/bonerad)、[腹部普通摄影](https://www.radiologyinfo.org/en/info/abdominrad)：各检查用途及局限的背景资料。
- [ACR / RSNA 腰痛检查选择](https://www.radiologyinfo.org/en/info/acs-low-back-pain)：仅针对腰痛，不是所有脊柱节段的诊断标准。[髋部疑似骨折检查选择](https://www.radiologyinfo.org/en/info/acs-acute-hip-pain-suspected-fracture)：针对跌倒或轻微外伤，不涵盖高速外伤或全部骨盆环损伤。
- [Johns Hopkins Medicine 颅骨普通摄影](https://www.hopkinsmedicine.org/health/treatment-tests-and-therapies/xrays-of-the-skull)、[ACR / RSNA 头部外伤检查选择](https://www.radiologyinfo.org/en/info/acs-head-trauma)：颅骨摄影及头部外伤影像背景，不能据此把普通颅骨片作为颅内损伤排除工具。
- [ACR / RSNA 鼻腔鼻窦疾病](https://www.radiologyinfo.org/en/info/acs-sinonasal-disease)：鼻窦疾病影像选择背景，不是所有颌面损伤的标准。[牙科全景摄影](https://www.radiologyinfo.org/en/info/panoramic-xray)仅用于说明与普通颌面平片的范围区别，牙科专用影像仍不支持。
- [ACR 儿童吞入或吸入异物](https://acsearch.acr.org/docs/3197198/Narrative)：颈部摄影及阴性片局限的特定临床背景，不推广为全部年龄或全部颈部疾病的规则。本次核对使用官方搜索索引的原始内容，全文直接抓取返回 403。[普通 X 线摄影背景](https://www.radiologyinfo.org/en/x-ray)用于其他部位的通用背景；该目录中的专用检查不因此纳入本项目。
- [多学会 AI 声明](https://pubs.rsna.org/doi/10.1148/ryai.230513)、[WHO 多模态模型指导](https://www.who.int/news/item/18-01-2024-who-releases-ai-ethics-and-governance-guidance-for-large-multi-modal-models)：AI 能力、验证和人工监督背景资料。

复核清单由本项目团队设计，用于组织普通 X 光影像的人工复核；不是指南原文，也不执行像素分析或自动质量测量。以上医学影像及 AI 背景资料于 2026-10-16 在线核对官方页面或注明的官方搜索索引，按检查部位返回固定索引，不是实时检索，不代表相关机构认可了本清单或模型，不能证明某张影像的诊断。原型尚未完成临床性能验证，不用于真实患者的诊断、分诊或治疗决策。
