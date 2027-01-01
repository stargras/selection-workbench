# 本机接口与集成合同

所有 `/api/` 请求要求 `X-Workbench-Local: 1`；写请求必须 `Content-Type: application/json`。拒绝未知 Host 或非同源 Origin，只监听回环。自定义头不是公网鉴权机制。最大 JSON 请求体 8 MiB；静态资源由同一服务提供。历史请求/响应的完整字段见 [共享类型](../shared/history.interface.ts)。

| 方法与路径 | 行为 / 失败边界 |
| --- | --- |
| `GET /api/v1/openapi.json` | 四个版本化只读业务操作的 OpenAPI 3.1 描述，与 MCP 使用相同 schema |
| `POST /api/v1/category-periods` | `{source,categories,start,end,operation}`。自然月取数/汇总/比较；缺项与不可比为 200 的领域结果，范围错误 400，指定实表无效或未配置 503，不回退到演示。见[字段与授权](WORKFLOWS.md) |
| `POST /api/v1/evidence-explanations` | 单列每项原值、角色及对照对象；`claimAssessment: not_evaluated` 不认证推论 |
| `GET /api/v1/products/{productId}/history` | 单商品七日、样例或本机事实；不同口径不合并，不返回原始批次、店铺名或原文 |
| `POST /api/v1/evidence-checks` | 无写入，只验证 P1/P2 教学证据。有效和领域拒绝都返回 200，参数错误 400。[调用示例及接入](PROTOCOLS.md) |
| `GET /api/status` | 返回数据位置、预演/删除模式与模型是否配置，不返回模型密钥 |
| `GET /api/review/one-observation` | 隔离虚构输入计算七个日期的真实展示口径，无业务写入 |
| `POST /api/selection-history/archive` | 接受规范化观测、来源、指纹；拒绝显式虚构/过期/非法字段；整批事务，回执区分新增与重复 |
| `POST /api/selection-history/query` | 按商品、口径、窗口、范围与指标查点/信号；不把其他口径的数拼进曲线 |
| `GET /api/selection-history/configuration`、`/batches` | 本机存储声明与批次分页；`/batches` 同前缀 |
| `POST /api/selection-history/confirm-day` | 人工确认该批日代表，不能用报告生成时间替代统计截止 |
| `GET` / `PUT /api/selection-history/followups` | 按商品读写人工跟进；重复商品参数可使用相同查询键 |
| `GET` / `PUT /api/schedule` | 计划与最近回执；原配置没有 `source` 时仍读文件；`source: "compass"` 要求确切 `account,category,windowKey`，可设 `pages`（默认 1），不用文件 |
| `GET /api/compass/status` | 只读当前专用窗口状态，不启动浏览器、不返回登录资料 |
| `POST /api/compass/open`、`/confirm`、`/close` | 同前缀；打开官方控制页、精确确认可见 `shop`、撤销授权并关闭专用浏览器 |
| `POST /api/compass/collect` | `{mode:"follow" 或 "fixed",shop,category,windowKey,pages}`。只返回整批已核实的 v1 商品数据和回执；不单独触发模型或飞书；关闭请求取消采集 |
| `POST /api/retention/preview` | 只读预演；没有公开删除接口 |
| `POST /api/ai/analyze` | 明确的 `task` 请求；无配置 503，响应不合法或超时 502；不向上游发浏览器身份，不把出站错误堆栈返回客户端 |
| `GET` / `PUT /api/integrations/feishu` | 本机查看配置、保存具体表链接；没有外部请求且不回传应用密钥 |
| `POST /api/integrations/feishu/preview`、`/append` | 前者读取飞书字段与快照键、产生计划；后者须提交刚才计划的摘要，重新核对目标后新增。两者同前缀，无后台自动同步。 |

写入顺序：输入投影 → DTO/范围校验 → 同一 SQLite 事务写批次与快照 → 校验回执 → UI 更新。CSV 的“已载入”不等于“已归档”。定时文件与手动文件使用相同窗口投影；一个计划窗口只接受该窗口数据，不会篡改来源元数据以匹配配置。
