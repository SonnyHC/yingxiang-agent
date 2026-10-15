# 面向影像医师的 AI Agent 辅助判读系统

第一版聚焦成人胸部 X 光片的教学与辅助复核。短品牌为“阅片搭子”。竞赛界面不展示学校、学生姓名及指导教师信息。

## 已实现的两种模式

- **教学流程**：三个明确标注虚构的文本案例，固定回复与可编辑草稿。未进行图像推理，不能作为模型准确率演示。
- **模型辅助**：服务端通过 DeepSeek 官方 API 调用 `deepseek-flash`，支持 PNG/JPEG/WebP 图像与文字；模型实际调用胸片清单和静态资料索引，再生成结构化草稿。错误不会静默回落为教学结果。

提供影像预览、临床背景、分项所见与不确定性、人工复核、文字报告导出及追问。无疾病分类阈值、临床准确率承诺或自动治疗流程。通用视觉模型未经本项目临床性能验证。

## 配置真实模型

在 Sites 的此站点设置 → Environment variables 中添加以下值，密钥及口令均启用 Secret：

| 名称 | 说明 |
|---|---|
| `DEEPSEEK_API_KEY` | 从 DeepSeek 开放平台创建的项目专用 API 密钥，不要写入代码或发到聊天 |
| `REVIEW_ACCESS_CODE` | 至少 16 位的评审体验口令，提供给评委；不等于 API 密钥 |
| `DEEPSEEK_MODEL` | 可选，当前固定支持 `deepseek-flash` |

环境变量保存后，需要重新部署已有版本才能生效。`/api/status` 只返回配置是否齐全，不返回密钥或口令。无配置时教学流程可用，真实模型调用关闭。

本地测试使用忽略的 `.dev.vars`，同样的变量名称。不要将任何密钥文件加入 Git。

## 开发与检查

```sh
npm run dev
node scripts/test-agent.mjs
npx tsc --noEmit
```

Sites 构建与发布按插件工作流进行；保留 `.openai/hosting.json` 的原 Site ID。

## 数据和访问边界

上传后先在浏览器预览，用户确认后才发送图像及文字到本站服务端，再转发 DeepSeek 官方 API。本站应用代码没有持久化病例、影像、对话或访问口令；模型服务商仍按其服务政策处理请求。不要上传患者身份信息。浏览器重绘图片会去掉文件元数据，但不能移除像素内烧录的身份文字，需要使用者自行核对。

公开页面可体验教学流程；真实模型通过服务端评审口令保护，另有 Worker 实例内的尽力限流。该限流不是跨实例的全局配额。正式开放大量访问前，应设置供应商额度并增加持久限流与监控。密钥不进入浏览器或下载报告。

## 资料与限制

- DeepSeek 官方视觉输入：<https://api-docs.deepseek.com/guides/vision/>
- DeepSeek 工具调用：<https://api-docs.deepseek.com/guides/tool_calls/>
- ACR / RSNA 胸片介绍：<https://www.radiologyinfo.org/en/info/chestrad>
- 多学会 AI 声明：<https://pubs.rsna.org/doi/10.1148/ryai.230513>
- WHO 多模态模型指导：<https://www.who.int/news/item/18-01-2024-who-releases-ai-ethics-and-governance-guidance-for-large-multi-modal-models>

参考资料仅为能力与流程背景，不是针对某张影像的自动确诊依据。当前仅测试软件流程；临床性能、真实 API 成功与公开链接可访问性需分别核验。
