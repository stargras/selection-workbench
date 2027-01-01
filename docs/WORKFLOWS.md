# 业务 Agent：目标、可用技能与停止条件

**目标：** 从运营明确选择的数据中给出可回查的商品或类目事实。不是后台采购代理，也不代表模型推荐正确。`SKILL.md` 是供宿主阅读的能力入口；[运行器](../scripts/run-selection-skill.mjs)是能直接用官方 SDK 调用 MCP 的实现。代码用[同一清单](../shared/category-periods.ts)约束网页和运行器；不要求评审者安装全局插件。

## 用一次真实调用理解过程

装好依赖并 `npm run build`。`npm run skill:review -- --demo` 启动临时数据库和回环服务，经 stdio 调用三个由运营指定的步骤，不使用模型。`npm run skill:review -- --demo --local-model` 改为由本机 Ollama 按虚构问题选步骤；需要已运行的 Ollama 和已安装模型，默认 `qwen2.5vl:7b`。`--study` 可追加于该命令，对两类问题各跑三次，最多六次规划，打印模型版本摘要、每次计划、耗时和匹配结果。不安装或下载模型。

工作台已启动时，也可向运行器的 **stdin** 输入任务。样例：

```sh
printf '%s' '{"scope":{"source":"example","categories":["收纳","清洁"],"start":"2026-09","end":"2026-11"},"steps":["read","compare"]}' | node scripts/run-selection-skill.mjs --input
```

运行器成功输出 `runId`、应用版本、调用顺序、各阶段耗时与结构化回执。MCP 已开始执行后若失败，报出回执 ID 与已返回的阶段，不将半份报告当作成功。不保存隐藏推理、自动上传调用轨迹或创建全局审计库；需要留档时由操作者在得到授权后单独保存。

将 `steps` 替换为 `question` 时，命令须另加 `--model`；这会向工作台已配置的模型发送**问题文本**，可能产生费用。在网页中也是只有按下「按问题调用模型规划」才请求；直接比较不请求模型。问题中不要填写敏感信息。若通过外部 Agent 使用，在支持目录型 Skill 的宿主中加载仓库 `skills/` 下需要的目录，并按[协议说明](PROTOCOLS.md)连接 stdio 服务。不改全局配置。

| 层次 | 允许什么 | 何时停止 |
| --- | --- | --- |
| 范围与权限 | 先确认来源、1–3 个唯一类目、连续 1–6 个自然月。打开页面不会读取实表 | 未授权、日期反向、文件无效均停止；不会换用样例 |
| 意图规划 | 模型只选 `read`、`summarize`、`compare` 的非重复子集与顺序；金额及文件内容不作为规划提示词。也可人工指定 | 未知动作、重复、额外参数拒绝，不执行未知脚本。没有模型时可由运营另选“直接比较” |
| 执行与证据 | [取数](../skills/category-observations/SKILL.md)、[汇总](../skills/category-rollup/SKILL.md)、[比较](../skills/category-comparison/SKILL.md)均使用 `review_category_periods`。每步保留相同范围及 K 格子，输出事实、覆盖、关系、人工确认位 | 首错即停止后续步骤。网页可取消；已通过校验的计划读数失败后，运营可按冻结范围手动重放一次（不调用模型）；再失败关闭这个重试入口，需重新确认或规划。这不是全站熔断器 |
| 产品结论 | `to` 相对 `from`：两区间不相交才能判升降；相邻月变化不等于持续趋势。累计只对同口径、无缺项的自然月成立 | `missing`、`ambiguous`、`overlap`、`incomparable` 都不能判断优劣；不追加库存、不写表 |

## 输入自己的月度汇总

只使用已获准的完整自然月来源，不从单次滚动榜单构造月份。先在**服务端**设置 `WORKBENCH_PERIOD_FILE` 为项目目录外的可信常规 JSON 文件绝对路径，重启工作台。首次成功读取后固定为该进程的快照，替换文件后须重启。最多 128 KiB、240 行；缺失以缺行表示，零用 `0`；上下界为非负整元。`basis` 标识来源、榜单范围、币种与统计定义一致的一组数据，不能为方便比较而强行用同一编号。重复的「类目＋月＋basis」拒收；同格存在不同 basis 显示歧义。

```json
{"version":1,"metric":"gmv","unit":"CNY","period":"calendar_month","timezone":"Asia/Shanghai","rows":[{"category":"收纳","month":"2026-10","basis":"retailA","lo":80,"hi":100}]}
```

网页选「运营指定的月表」。外部 MCP 还须由操作者在**客户端启动环境**设置 `WORKBENCH_MCP_ALLOW_PERIOD_FILE=1` 才能用 `source:"export"`；它是对**这整个汇总文件**的披露授权，不是单商品 ID 白名单，不适合装入不同客户的数据。模型参数不能设置路径或扩大授权。本机 REST 服务面向同一 OS 信任域。文件由运营保管，既不复制到 SQLite，也不被七日清理或数据库备份覆盖。若未提供月表，只能报告七日库的实际观测，不声称有历史月份。
