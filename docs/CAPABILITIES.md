# 能力验收：从需求到证据

阅读方式：**实现**指有可运行入口与负例；**演练**指隔离环境验证；**待外部验收**不是通过。代码存在、模型能返回、运营实际受益，是三件不同的事。

| 能力与输入 | 入口与可复验行为 | 判断与限制 |
| --- | --- | --- |
| 取数与查询：文件、已授权榜单、单商品历史 | [数据入口](COMPASS.md)、[本机 API](API.md)、[MCP 实操](PROTOCOLS.md)。真实 HTTP 与 SQLite、官方 SDK stdio 对账 | 已实现；授权店铺的现场读取须由使用者验收；不把夹具当作真人店铺 |
| 工具封装为可组合 Skill | [场景入口](../skills/selection-review/SKILL.md)及[取数](../skills/category-observations/SKILL.md)、[汇总](../skills/category-rollup/SKILL.md)、[比较](../skills/category-comparison/SKILL.md)。`npm run skill:review -- --demo` 显示逐步回执、命中的 Skill 和人工决策状态 | 已实现；使用一个只读业务工具的不同操作，不虚构三个后端或三个子 Agent |
| 自然语言跨月比较多个类目并找风险 | 网页「AI 选品 → 跨月类目分析」，或[可执行工作流](WORKFLOWS.md)。虚构样例可回引 K1/K2；实表须运营配置。模型可选择不同步骤，但不能替换来源、类目和月份 | 已实现；仅完整自然月的人民币 GMV 区间。滚动窗口不是月度销售，不从七日库推算数月 |
| 人机协同选品 | [产品契约](CONTRACT.md)、[真实工单](evidence-change.md)。采集、入池、确认分析分开，规则报告保留，AI 提假设，运营确认、保存或不采用 | 已实现；模型失败不算交付合格报告 |
| 配套评估与失败反馈 | [量表](RUBRIC.md)、[真实模型实验](experiments/RESULTS.md)、[运营盲评](experiments/OPERATORS.md)、[失败用例模板](../.github/ISSUE_TEMPLATE/evaluation.yml)。来源、失败、分歧与重复运行分别记录 | 有实测与回归；人为行动价值没有由模拟投票代证，也没有自动上传运营反馈 |
| 减少每款选品耗时与人工动作 | [配对计时方案](experiments/EFFICIENCY.md)、[统计负例](../tests/integration/efficiency.test.mjs)。按任务、运营、版本和质量配对，分别算耗时与动作差 | 测量能力已实现；没有可交付的历史现场原始配对数据，收益数值**未验证** |
| 数据迁移与服务器交付 | [从备份恢复到新实例、云主机访问](CLOUD-RECOVERY.md)、[恢复演练](../tests/integration/transfer.test.mjs) | SQLite 恢复演练；提供单运营者 Linux 配置。客户云、真实云表、多租户隔离均不是已验收项 |
| 容器交付与数据持久化 | [Compose 与重建验收](CONTAINERS.md)；一条命令验证网页、受保护 REST、MCP 和跨容器读回 | 无默认模型或登录态；以对应提交的 Linux 容器任务结果为准 |
| 限制需求发散、架构膨胀与验证过重 | [维护入口](../AGENTS.md)、[架构](ARCHITECTURE.md)、[取舍](DECISIONS.md)、[验证分级](VERIFICATION.md)、[历史 PR 实录](CASEBOOK.md)、[临时例外清单](temporary-exceptions.json) | 有可执行门禁。临时例外不得免除权限、数据质量及出站确认 |

**产品边界：** 工作台服务于选品决策，不提供通用审批、视觉单据识别、模型训练或生产影子流量平台。允许模型挑选已登记的业务 Skill，并不等于系统会选择或训练不同模型。
