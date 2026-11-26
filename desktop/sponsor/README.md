# 阅片搭子桌面版团队模型服务

桌面端在本机执行核对、工具调用、报告整理和追问。此 Worker 提供模型配置状态，验证桌面端发出的模型请求、预留赞助额度，并将材料交给对应供应商。Windows 和 macOS 安装包均使用同一服务。

- `GET /v1/status` 返回两个模型的配置状态。
- `POST /v1/chat/completions?role=vision|review` 接受桌面端生成的普通 X 线工作流消息和 `X-Install-ID`。Qwen 负责观察，DeepSeek 负责复核与追问。
- 在 Sites 环境设置中配置 Secret `VISION_API_KEY` 和 `REVIEW_API_KEY`，D1 绑定为 `DB`。SQL 迁移随发布包提交。
- 按 UTC 自然日计数。每个安装每天最多调用 30 次模型，团队合计 120 次。一次完整阅片通常使用多次模型调用。数据库只存日期、当日设备哈希和已预留调用数。新设备当日首次调用时清理早于昨日的计数。

在本目录运行 `npm test` 和 `npm run build`。在产品主仓库安装依赖后运行 `node --import tsx desktop/sponsor/scripts/workflow-fixtures.mjs`，检查实际阅片代码产生的请求仍符合已发布的协议。修改模型提示后，在主仓库加 `--write` 更新策略，再构建并重跑检查。
