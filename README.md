# 面向影像医师的 AI Agent 辅助判读系统

胸部 X 光片教学与辅助复核原型，短品牌“阅片搭子”。竞赛界面不展示学校、学生姓名及指导教师信息。

## 模型如何协作

可配置一个或两个模型角色。不同角色可以使用不同供应商的 API，也可以使用同一供应商。调用两次同一个模型不能称为两个独立模型的验证。

双角色流程：影像和文字 → 初读模型提取质量限制与所见 → 复核模型读取原图（可关闭）和初读候选 → 调用复核清单及静态资料索引 → 生成草稿并列出一致点、分歧和未解决问题 → 使用者编辑、复核、导出。

第二阶段会看到第一阶段输出，属于有上下文的复核，不是盲法独立判读。仅接收文字时会标明未进行第二次图像复核。模型意见相同不构成真实性或临床准确性的证明。

首页直接进入影像判读：上传获授权且已脱敏的胸部 X 光片，补充已知资料后提交。服务端调用配置的模型并验证返回结构；阶段失败会明确报错。模型未配置时不能提交判读。

三个虚构文本案例及固定回复仅保留为内部开发回归夹具，不在首页提供入口，也不作为模型失败时的替代结果。

提供临床信息补充、影像预览、分项所见、依据与不确定性、追问、人工复核和 TXT 导出。当前无 DICOM 支持、病灶检测器、分割模型、自动测量或临床准确率结论。

结果区提供“判读结果、报告草稿、追问讨论”三个页签。关键待核实问题合并到判读结果；模型名称、执行步骤及初读/复核原文保留在默认收起的详情中。TXT 导出仍包含当前编辑草稿与完整过程记录。

后端将复核动作与未解决问题确定性合并到最终核实清单，只去除完全相同的内容，保留问题主题，不依赖模型自行合并。措辞不同的相似问题仍可能分别保留，以免误删不同问题。

模型默认采用专业简洁的表达：摘要约两句话，报告草稿以 200–350 字为目标，追问直接回答当前问题。同类限制合并，避免逐模型叙述和反复复述。篇幅是提示词目标，不是硬截断；复杂病例的重要异常、依据和不确定性仍须完整保留。实际输出长度与内容质量需要真实调用检查。

## 配置方式

打开此站点的 Sites 设置 → Environment variables。API 密钥启用 Secret，其余为普通配置。保存后重新部署，站点才会应用新设置。不要将密钥发到聊天或填写在公开网页。

### 方案一：先使用一个 DeepSeek API

| 名称 | 填写内容 |
|---|---|
| `MODEL_PIPELINE` | `single`，默认值 |
| `DEEPSEEK_API_KEY` | DeepSeek API 密钥，Secret |

旧版配置可继续使用。默认图像模型 `deepseek-flash`。评审可直接使用页面，无需口令或 API 密钥。

### 当前选用：Qwen3.8-Max 初读 + DeepSeek 图像复核与推理

这是团队选定的模型组合，当前部署已配置两家 API Secret。已通过非医疗测试图的图像输入检查，以及虚构胸片文字的双模型、复核工具调用和报告生成测试；尚未完成真实胸片数据的性能验证，不代表本项目已证明其临床效果优于其他组合。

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

千问使用阿里云百炼 API，密钥与接口地域必须一致。当前配置为北京地域兼容地址；官方文档确认该地址仍可使用，也可改为控制台提供的业务空间专属地址。不要直接换成 QwenCloud 或其他平台的密钥。Qwen3.8-Max 初读采用非思考模式输出结构化观察，DeepSeek 复核开启思考模式。已有明确配置的 Qwen-VL 模型仍受支持。

供应商支持 `deepseek`、`qwen`。角色密钥缺省时，仅会回退到同一供应商的 `DEEPSEEK_API_KEY` 或 `DASHSCOPE_API_KEY`，不会把一家密钥转交给另一家。初读模型必须支持图像；复核关闭图像输入时才可使用纯文字模型。未接入任意第三方中转域名。

若选择 Qwen 作为复核角色，请使用 `REVIEW_THINKING=false`：本原型强制完成指定工具调用，Qwen 的思考模式与该参数组合不兼容；配置检查会拒绝这个组合。DeepSeek 复核支持 `REVIEW_THINKING=true`。

`/api/status` 仅公开角色、模型名、资料接收方和配置是否齐全，不返回密钥或端点。“配置齐全”不表示已验证账号额度、权限或模型连通性。真实接入仍需使用授权脱敏教学材料完成端到端测试。

两阶段会增加请求、费用和等待时间，工具调用与追问也会增加请求。费用按各供应商规则计，本原型不估算或保证固定成本。

## 开发与检查

```sh
npm run dev
node scripts/test-agent.mjs
node scripts/test-agent-worker.mjs
npx tsc --noEmit
```

本地密钥放在 Git 忽略的 `.dev.vars`；`.env.example` 仅含无密钥示例。Sites 构建和发布遵循插件流程，保留 `.openai/hosting.json` 的原 Site ID 和原有访问权限。

## 数据和访问边界

上传后先在浏览器预览，确认提交后才将材料发送至本站服务端和已配置的模型供应商。双模型模式可能将同一材料交给两个供应商。本站应用不持久保存病例、影像或对话；供应商按各自政策处理请求。仅使用获授权、已脱敏的教学材料。浏览器重绘去除文件元数据，不能遮除像素内的身份文字。

公开页面可直接使用实时调用，无需口令。接口保留 Worker 实例内的尽力限流；它不是跨实例全局配额。密钥不进入浏览器或报告。公开访问、接口连通、软件测试和临床有效性必须分别核验。

## 参考与后续方向

本次独立实现接口适配与协作页面，借鉴产品交互和模块化设计；未复制阿福品牌或素材，未集成或运行下列项目的模型权重。比较见 [研究与实现记录](RESEARCH.md)。

- [MedRAX](https://github.com/bowang-lab/MedRAX)：胸片 Agent 的模块化工具设计。框架许可证不自动覆盖各工具及模型权重。
- [OHIF](https://github.com/OHIF/Viewers)：专业影像工作台设计。当前普通图片预览并非 OHIF，不能替代医学影像阅片器。
- [DeepSeek 图像输入](https://api-docs.deepseek.com/guides/vision/)、[工具调用](https://api-docs.deepseek.com/guides/tool_calls/)、[思考模式](https://api-docs.deepseek.com/guides/thinking_mode/)。
- [Qwen3.8-Max 模型说明](https://www.alibabacloud.com/help/en/model-studio/qwen3-8-max)、[阿里云百炼兼容接口与地域](https://help.aliyun.com/zh/model-studio/qwen-api-via-openai-chat-completions/)、[视觉接口](https://help.aliyun.com/zh/model-studio/qwen-vl-compatible-with-openai)。
- [ACR / RSNA 胸片介绍](https://www.radiologyinfo.org/en/info/chestrad)、[多学会 AI 声明](https://pubs.rsna.org/doi/10.1148/ryai.230513)、[WHO 多模态模型指导](https://www.who.int/news/item/18-01-2024-who-releases-ai-ethics-and-governance-guidance-for-large-multi-modal-models)。

参考资料是固定背景索引，不是实时检索，不能证明某张影像的诊断。原型未经临床性能验证，不用于真实患者的诊断、分诊或治疗决策。
