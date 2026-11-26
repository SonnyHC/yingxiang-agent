# 阅片搭子桌面版团队模型服务

桌面端在本机执行核对、工具调用、报告整理和追问。此 Worker 提供模型配置状态，验证桌面端发出的模型请求，并将材料交给对应供应商。Windows 和 macOS 安装包均使用同一服务。

- `GET /v1/status` 返回两个模型的配置状态。
- `POST /v1/chat/completions?role=vision|review` 接受桌面端生成的普通 X 线工作流消息。Qwen 负责观察，DeepSeek 负责复核与追问。
- 在 Sites 环境设置中配置 Secret `VISION_API_KEY` 和 `REVIEW_API_KEY`。

在本目录运行 `npm test` 和 `npm run build`。在产品主仓库安装依赖后运行 `node --import tsx desktop/sponsor/scripts/workflow-fixtures.mjs`，检查实际阅片代码产生的请求仍符合已发布的协议。修改模型提示后，在主仓库加 `--write` 更新策略，再构建并重跑检查。
