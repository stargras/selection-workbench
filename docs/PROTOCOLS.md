# 两种协议，一份业务事实

运营在网页上查看观测，Agent 从外部工具查询同一问题。差别应是**怎样访问**，不是两个入口给出不同结论。网页调用 v1 REST；MCP 把单品历史、整组引用、逐项解释和自然月类目分析映射到同一后端。工具发现、调用和结构化结果走标准 MCP stdio，不把 HTTP 接口改名为 MCP。

## 先跑一次

按 [README](../README.md) 安装依赖，运行 `npm run review:protocols`。它自建临时目录和回环服务，退出时清除；不读取你平时的工作台，不请求店铺、模型或飞书。可发现四个工具、复核一条有效观测及十二组引用判定。两端不一致时进程非零退出。[SDK 客户端](../tests/support/protocol.mjs)、[固定用例集](../tests/fixtures/protocol-evidence.json)、[混合引用详解](evidence-change.md)均可核查。月表使用同一 MCP 服务；单独的复现命令与文件格式见[可组合工作流](WORKFLOWS.md)。

## REST：检查原始响应

先启动 `npm run demo`，在另一终端执行（示例使用 macOS/Linux shell；Windows PowerShell 可用 `Invoke-RestMethod` 设置相同的 headers 和 JSON body）：

```sh
curl -sS -H 'X-Workbench-Local: 1' \
  'http://127.0.0.1:4173/api/v1/products/810001/history?source=example&window=week&metric=gmv&end=2026-12-07'

curl -sS -H 'X-Workbench-Local: 1' -H 'Content-Type: application/json' \
  -d '{"basis":"observation","references":["P3.gmv"]}' \
  http://127.0.0.1:4173/api/v1/evidence-checks

curl -sS -H 'X-Workbench-Local: 1' http://127.0.0.1:4173/api/v1/openapi.json
```

首项返回 `status: "single_scope"`、`observedDays: 1`、`lineAllowed: false`，12 月 7 日是 `100–200 元`，其余六天为空，不是零。第二项返回 HTTP 200、`verdict: "reject"`：检查成功执行，引用本身非法。换成 `P1.gmv` 得到 `pass`，但 `requiresHumanReview` 仍为 `true`。只读检查用 POST 是因为输入是一组结构化引用，不是为了写入记录。

`source`、`window`、`metric`、`end` 都要显式传。`example` 仅支持上面的固定历史组合；`local` 读取当前实例已归档的单商品数据。时间轴固定为北京时间截止日及前六日；`window` 是每条快照的统计口径，不是时间轴长度。无匹配返回 `empty`；同商品命中多个口径返回 `ambiguous_scope`，两者都不画线。界面可经原生历史功能核对具体口径。单口径但未采/指标不可用会在点的 `state` 中区分，不返回原文及店铺字段。证据接口始终只检查虚构 P1/P2，不以此代替真实报告验证。

OpenAPI 3.1 描述上述单品与证据操作，以及 `POST /api/v1/category-periods`。`explain_selection_evidence` 返回 `items`、`supportsBasis` 和 `claimAssessment`；原整组检查字段不变。输入输出取自[单品／证据合同](../shared/protocol-contract.ts)和[月表合同](../shared/category-periods.ts)，其余运营接口见[本机 API](API.md)。无效输入 400，缺少本机保护头 403，不存在的虚构单品组合 404。

## MCP：连接自己的客户端

先用 `npm run demo` 启动工作台（也会构建合同），保持服务运行。让支持标准 stdio 的客户端启动已安装的 Node 24 和脚本；以下是采用 `mcpServers` JSON 配置格式的示例。替换两处绝对路径。不要把有横幅输出的 `npm run mcp` 当作协议进程，stdout 必须只含协议消息。

```json
{
  "mcpServers": {
    "selection-workbench": {
      "command": "/absolute/path/to/node",
      "args": ["/absolute/path/to/selection-workbench/mcp/stdio.mjs"],
      "env": {"WORKBENCH_PORT":"4173"}
    }
  }
}
```

Windows 可填 `C:\\Program Files\\nodejs\\node.exe` 和脚本的实际绝对路径。若用 `npm run desktop`，改端口为 `4183`。脚本不自动启动数据库或网页；后端未启动时仍能发现工具，调用会明确失败。可在客户端询问：**“用示例商品 810001、week、gmv，查截至 2026-12-07 的七日观测。有证据说它连续增长吗？”** 应收到一个数值点，而不是七个日销量。

| 动作 | 谁能做 |
| --- | --- |
| 查虚构历史、核对教学引用 | 默认允许；不需要密钥 |
| 查本机真实商品的七日数值 | 默认拒绝。在客户端的 `env` 中显式设置 `WORKBENCH_MCP_PRODUCT_IDS` 为逗号分隔的精确 ID（最多 32 个），重启 MCP 进程生效；撤销时移除并重启 |
| 查运营提供的完整自然月表 | 服务端绑定 `WORKBENCH_PERIOD_FILE`，调用端启用 `WORKBENCH_MCP_ALLOW_PERIOD_FILE=1`。只给获准读整张汇总表的客户端，不接受路径参数 |
| 列举全部商品、获取原始批次/店铺身份、登录、抓取、写表、清理、调用付费模型 | 不提供 MCP 工具。客户端无法通过工具参数新增授权 |

商品 ID 授权是操作者对该 Agent 客户端的数据披露决定；若客户端把结果交给云模型，数据可能离开本机。仅授权获准外发的数据。此边界只适用于此适配器，不能约束一个另有本机 shell/HTTP 权限的程序。不要把回环服务代理到公网。
