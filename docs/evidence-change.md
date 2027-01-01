# 混合证据的逐项核对

在网页的「五分钟评审」展开固定教学池，点击「核对金额和缺失件数」。整组观察通过，`P1.gmv` 的原值为 `100–200` 元，`P1.qty` 的原值为 `null`。金额支持观察，件数只说明本次快照缺少数据。「因此销量上涨」仍是待运营验证的假设。

## 核对同一个例子

| 用途 | 引用 | 逐项解释 |
| --- | --- | --- |
| 观察 | `P1.gmv`、`P1.qty` | 金额支持观察，缺失件数作为背景。 |
| 缺项 | 同上 | 金额作为背景，空值支持缺项核对。 |
| 比较 | `P1.gmv`、`P2.gmv`、`P1.qty` | 两款商品的金额互为对照，P2 原值为 `50–80` 元。件数仅作缺失背景。 |
| 比较 | 两次 `P1.gmv` | 原顺序保留，两项都没有比较对象，整组拒绝。 |
| 观察 | `P1.gmv`、`P3.gmv` | P1 仍有原值，P3 明确标为样本外，整组拒绝。 |

外部客户端调用 `explain_selection_evidence`，或在启动的工作台内使用 `POST /api/v1/evidence-explanations` 并带 `X-Workbench-Local: 1`。两端接受同一输入，例如 `{"basis":"observation","references":["P1.gmv","P1.qty"]}`。`items` 按请求顺序逐项返回引用编码、原值、字段与窗口说明、角色、是否支持当前用途，以及比较对象。`claimAssessment` 固定为 `not_evaluated`，`requiresHumanReview` 为 `true`。旧 `POST /api/v1/evidence-checks` 和 `check_selection_evidence` 继续返回原来的六个字段和判定。

## 仓库约束与取舍

- [产品契约](CONTRACT.md)与[架构边界](ARCHITECTURE.md)要求事实由程序从本次勾选快照计算。正式报告、教学入口共用字段索引和校验规则。模型返回的角色、原值和比较对象不参与计算。新报告只额外保存经核对的 `basis`，重开和下载时从报告自身快照重新解释；旧报告显示原始字段，并提示缺少已保存的用途。
- 同口径沿用既有分组，包括来源、批次、数据集模式、窗口、日期范围、时区及类目。比较还须有不同商品的同字段非空值；标题和名次变化继续只作线索。保留相关背景可以让运营同时看到金额和缺失件数，因此没有采用「混合引用一律拒绝」。
- [协议合同](../shared/protocol-contract.ts)的旧输出是严格对象。新建只读操作可以让旧客户端照常解析。新操作仅接受固定教学快照的用途和引用，不接收真实小盘、正文、调用方自报的角色或授权。没有新增模型评分、结论文本判定、服务进程或数据库迁移。
- 按 [AGENTS.md](../AGENTS.md) 和[验证分级](VERIFICATION.md)，协议变更走全量检查和独立服务冒烟。普通导入与后台任务沿用原来的调用路径。

## 复验记录

所有命令在本 checkout 根目录使用 Node `24.22.3` 及现有依赖运行。数据为虚构快照，HTTP 服务使用临时 SQLite 和回环端口，MCP 经 SDK 的 stdio 客户端调用。

- 基线 `03562ee`：`evaluateExampleEvidence('observation',['P1.gmv','P1.qty'])` 返回 `pass: true`，仅带整组引用成立的消息。
- 红测提交 `849533a`：执行 `node --disable-warning=ExperimentalWarning --import ./tests/collector/register.mjs --test tests/collector/review-case.test.ts tests/collector/pool-report.test.ts`，9 项通过、3 项失败，分别缺少逐项输出、报告用途和比较对象。先 `npm run build`，再运行 `node --test tests/integration/protocol-rest.test.mjs` 和 `node scripts/review-protocols.mjs`，旧 v1 混合响应断言通过，新 REST 路径实际返回 404，SDK 只发现两个旧工具。首次沙箱回环监听被拒，取得本机测试权限后复现了上述业务失败。
- 修正后，同一领域命令 12/12 通过，`npm run review` 35/35 通过，`npm run typecheck` 通过。`npm run review:protocols` 实际发现三个工具；E01–E12 在 REST、MCP 结构化结果和 MCP 文本中一致。非法附加字段被拒绝，同一虚构输入的旧响应逐字段保留。
- 导入使用虚构 CSV，核对归档回执和回环模拟模型的请求计数；后台测试重启服务，消费到期文件并核对归档和零请求。显式模型请求另用本地模拟应答作阳性对照。
- `node --test tests/integration/evidence-panel.test.mjs` 挂载真实 React 组件并点击观察、比较、缺项和越界样例，读取真实 REST 返回的逐项文字。一次临时服务启动超时，独立重跑通过。
- 最终 `npm run verify` 通过客户端类型检查、生产构建、471 项领域测试、22 项集成测试和源码审查，跳过 0 项。上述定向套件包含在全量计数中。
- `npm run test:browser` 在启动 Chrome 子进程时以 `SIGABRT` 退出。当前也没有可连接的应用内浏览器。DOM 交互已覆盖上述四种入口，桌面浏览器布局、完整浏览器脚本和 Windows 实机留待验收。没有登录店铺、连接真实模型或评估经营效果。
