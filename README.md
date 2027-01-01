# 选品工作台 · Selection Workbench

选品工作台帮助电商运营从榜单里挑出值得跟进的商品：导入商品数据，按类目、价格和历史表现筛选候选，再把勾选商品放进小盘逐项比较。**规则报告写明入选依据和缺失数据；AI 提出待验证的假设，由运营决定是否采纳。** 仓库附有可直接运行的虚构样例。

[文档导航](docs/README.md) · [Agent 维护约束](AGENTS.md) · [业务工作流](docs/WORKFLOWS.md) · [本仓库的 CI 与容器验收](https://github.com/stargras/selection-workbench/actions/workflows/verify.yml)

**第一次看，先问一个业务问题：** 商品有支付金额，但没采到成交件数。把两项放在一起，能证明“销量上涨”吗？不能。现在网页、下载报告和 MCP 都能指出哪项支持观察、哪项只是缺口，而不会把整句推论认证为真。

## 一张图看懂：谁选步骤，谁算事实，谁做决定

以“比较收纳和清洁三个自然月的表现”为例。这是**一个 Agent 编排多个只读 Skill**，不是多个模型互相投票。运营定范围，模型可选步骤；金额、缺月和可比性由后端判定。

```mermaid
sequenceDiagram
    actor H as 运营
    participant W as 网页或 CLI 编排器
    participant M as 可选模型
    participant T as MCP stdio
    participant B as Nest REST 与月表计算
    H->>W: 固定来源、类目、起止月份
    opt 运营显式要求模型规划
        W->>M: 通过后端发送问题，不发送月表
        M-->>W: 候选步骤
    end
    break 范围或计划不合法
        W-->>H: 停止，不执行工具；可改用直接比较
    end
    loop 按已校验的步骤执行：取数、汇总或比较
        alt 网页
            W->>B: 同源 REST，带冻结范围
        else CLI
            W->>T: SDK 调用已登记只读工具
            T->>B: 同一 REST 接口与范围
        end
        break 任一步骤失败
            W-->>H: 停止后续步骤；网页允许人工按原计划重试一次，不再调用模型
        end
        B-->>W: 经原入口返回格子证据与覆盖情况
    end
    W-->>H: 展示回执；缺月不合计，区间重叠不排名，由运营决定
```

顺着代码读：[范围与执行顺序](shared/category-periods.ts) → [网页 REST](client/src/pages/selection-workbench/CategoryPeriodPanel.tsx) 或 [CLI → MCP](scripts/run-selection-skill.mjs) → [后端事实计算](server/protocol/category-periods.ts)。自然月读取样例或指定月表，**不入 SQLite**。另一条商品流程则把七日观测归档到 SQLite：普通采集不请求模型，运营勾选并确认小盘分析后才生成双模块报告；AI 不可用时保留规则报告，最终由运营决定。

| 你有多少时间 | 从这里开始 |
| --- | --- |
| 1 分钟，不安装 | 看[工作单：混合引用不能证明销量上涨](docs/tasks/mixed-evidence.md)，再看[从失败用例到修复的记录](docs/evidence-change.md)。能逐项核对旧行为、新判断以及没有改变的接口。 |
| 3 分钟，能跑代码 | 装好下方依赖，执行 `npm run review:protocols`。实际 REST 与官方 MCP 客户端会复核同一句话；无店铺、无模型、无业务写入。 |
| 5 分钟，看工程判断 | [为什么样式只测 59 秒，而维护契约会被拦下](docs/CASEBOOK.md)；[真实模型在哪些地方没帮上忙](docs/experiments/RESULTS.md)。 |

## 五分钟开始

安装 `.nvmrc` 指定的 Node.js **24.22.3**，进入本目录。安装依赖需要公共 npm 网络；安装后，体验主流程不需要外网。

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm run demo
```

打开终端打印的 `http://127.0.0.1:4173`，停止服务按 `Ctrl+C`。Mac/Windows 也可用 [启动入口](launch/)。不要求 Docker、云数据库或平台 CLI。

**只想跑容器？** 在仓库根目录运行 `docker compose up -d --build --wait`，打开 `http://127.0.0.1:4184`。同一个 Nest 服务提供网页与 API，SQLite 存在命名卷；无需在宿主机安装 Node。需要罗盘现场登录时用桌面入口，不把登录态交给容器。[端口、备份与重建验收](docs/CONTAINERS.md)

1. 在默认的 **免登录体验 / 文件导入** 点击 **载入虚构商品**。打开大盘，把一款商品加入小盘，勾选「报告纳入」，生成并确认报告。
2. 不配置模型时，规则报告仍可保存、下载；AI 区域会明确提示未配置，不用静态文本冒充真实调用。
3. 展开 **五分钟评审**：运行七日视图，查看一次滚动观测为何只有一个点；点击 **复现越界引用 P3**，看到正式报告校验器拒绝样本之外的引用。

有店铺权限的运营人员可选 **运营在线采集 → 打开罗盘官方登录窗口**。在官网手动登录、选择短视频榜，再回到工作台确认店铺。采集可以跟随官网当前选择，也可以指定统计窗口和类目。浏览器要求、定时采集条件和现场核对步骤见[在线采集说明](docs/COMPASS.md)。

## 用 Agent 复核网页上的结论

装好依赖后运行 **`npm run review:protocols`**。命令自建隔离的 HTTP 与 MCP stdio 服务，用官方客户端发现工具并比对结果。要复核跨月类目，再运行 **`npm run skill:review -- --demo`**：同一个范围依次取数、汇总、比较，缺月不给总额，区间交叠不给排名。[Skill 与自然语言路由](docs/WORKFLOWS.md)区分运营指定步骤与模型选路，两者都不能改变已确认范围。

| 网页和脚本通过 REST 做什么 | Agent 通过 MCP 调哪个工具 | 先看哪个结果 |
| --- | --- | --- |
| `GET /api/v1/products/{productId}/history`：查询一款商品的七日观测 | `query_product_history` | 七天只有一条 GMV 观测，缺的六天不补零、不连线 |
| `POST /api/v1/evidence-checks`：检查固定教学快照的引用 | `check_selection_evidence` | `P1.gmv` 属于样本；`P3.gmv` 越界；两者都是成功执行的检查 |
| `POST /api/v1/evidence-explanations`：逐项解释混合引用 | `explain_selection_evidence` | `P1.qty` 是缺失背景，不是已观测销量；不裁决自然语言结论 |
| `POST /api/v1/category-periods`：读取、汇总、比较自然月类目区间 | `review_category_periods` | 样例六个格子只有五个有值；清洁缺月不补零，收纳的一次下降不等于持续下跌 |

[亲手用 curl、接入 MCP 客户端、查看 OpenAPI](docs/PROTOCOLS.md) · [为什么只开放只读操作](docs/DECISIONS.md) · [通过检查为什么仍可能给出差建议](docs/RUBRIC.md)

| 想看什么 | 入口 |
| --- | --- |
| 一条真实决策如何约束后续改动 | [评审导览：从规则到负例](docs/REVIEW.md) |
| 哪些能力可运行，哪些结论还缺证据 | [能力验收表](docs/CAPABILITIES.md) |
| 可以采哪些数据、怎样筛选、报告保存在哪里 | [功能与使用范围](docs/FEATURES.md) |
| 数据落在哪、如何设置定时与 AI | [运营与部署](docs/OPERATIONS.md) |
| 怎么让另一个编码 Agent 接手 | [AGENTS](AGENTS.md) → [契约](docs/CONTRACT.md) → [架构](docs/ARCHITECTURE.md) → [验证分级](docs/VERIFICATION.md) |
| 哪些实际跑过、哪些还没验收 | [验证记录与边界](docs/VALIDATION.md) |

## 项目骨架

```text
.github/                        分级 CI、变更模板与问题模板
client/src/
  pages/selection-workbench/    大盘、小盘、规则、类目、AI 和报告
    rules/                      纯规则：去重、打分、利润、可解释结论
    collector/                  CSV/JSON 导出协议、窗口和类目快照
    service-report/             勾选证据、规则报告、AI 报告验证
    hooks/                      浏览器侧订阅、历史读写与状态
  components/ui/                业务用到的基础控件
  lib/                          本机 API、链接和公共工具
server/
  local/                        SQLite、定时任务、模型网关、只读评审回放
  compass/                      可选官方浏览器、店铺确认、可见榜单读取和范围校验
  protocol/                     版本化只读 REST、投影、OpenAPI 3.1 描述
  modules/selection-history/    口径、归档、信号、趋势、跟进、七日保留
shared/                         前后端共用的数据合同
mcp/                            标准 stdio 工具适配；不另开 HTTP 端口
skills/                         场景路由、取数、汇总与比较工作说明
deploy/                         单用户回环服务的部署模板
tests/
  collector/  selection-rules/  业务单测及负例
  integration/  support/        真实 HTTP/SQLite、调度与隔离夹具
  fixtures/                     虚构输入
scripts/  launch/               构建、验证、备份、源码打包、双平台启动
docs/                           操作、评审、决策、接口与发布说明
```

## 维护者常用命令

| 命令 | 用途 |
| --- | --- |
| `npm run review` | 定向运行证据、报告和趋势案例，不用密钥 |
| `npm run desktop` | 从正常桌面启动同一双入口应用；默认端口 4183，避免占用 4173 预览 |
| `npm run verify` | 类型、生产构建、业务回归、真实本机集成、源码检查 |
| `npm run test:browser` | 构建后用隔离浏览器跑操作链；需 Chrome 或 Playwright Chromium |
| `npm run test:model -- --confirm-live` | 已启动且显式配置模型后，只发送一个虚构测试，可能计费 |
| `npm run backup -- /path/to/new.sqlite` | 一致性备份本机数据库，不覆盖已有文件 |
| `npm run export:table -- snapshots new.csv` | 将一张本机表导出供迁移或人工导入飞书，不上传 |

**范围说明：** 定时可选择本地导出文件或已授权的官方网页。两者不会相互替代，不会调用模型或自动写飞书。飞书是[可选的手动快照同步](docs/FEISHU.md)。对外演示与业务数据分离。完整索引见 [文档目录](docs/README.md)。
