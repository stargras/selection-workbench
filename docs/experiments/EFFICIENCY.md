# 怎样验证每款选品的实际耗时与人工动作

这是工作现场的测量协议，不是模型推理基准。开始前让运营同意参与；固定题集、工作台提交、对照工具和质量量表。**当前没有可供复验的现场配对记录**；既不宣称节省了若干分钟，也不把缺少数据写成零收益。

1. 一题只做一款选品决策，使用同样日期、类目、指标和可获得的资料。开始是看到题目，结束是交付“采用／暂缓／不采用＋证据＋下一步”。预先定义一次人工动作：例如一次查询提交、切换数据源、手工抄录或人工确认；不计秒表命令。同一批评测不改变定义。
2. 同一运营以两种方式完成同一题：`manual` 使用原来的人工办法，`workbench` 使用工作台。不同人或题目交替先后；同一人不要并行计时。等待模型、缺数据和失败的时间都保留，不只选成功快的样本。按真实操作记录动作数；本工具不跟踪桌面、账号或键盘。
3. 由另一位评审核对任务、证据口径与缺失处理；通过为 `pass`，未达标为 `fail`，中止为 `aborted`。开始前约定判定与中止标准，不能为了计算收益而改成通过。熟练度、网络、等待和顺序均可能影响结果。

在源码目录运行，传一个**位于项目外**的目录。以下是演练命令，仅演示操作者如何按事件记录时间，不是历史业务样本：

```sh
node scripts/operator-timing.mjs init ../study-demo rehearsal 77f4296 cases-v1 rubric-v1
node scripts/operator-timing.mjs start ../study-demo R1 C1 manual
# 实际完成任务后：最后的 8 是观察者数到的动作数示例
node scripts/operator-timing.mjs finish ../study-demo R1 C1 manual pass 8
node scripts/operator-timing.mjs start ../study-demo R1 C1 workbench
node scripts/operator-timing.mjs finish ../study-demo R1 C1 workbench pass 4
node scripts/operator-timing.mjs report ../study-demo
```

现场另建目录，用 `field`、实际提交号及固定题集/量表编号初始化。计时取本机时钟，不接受 CLI 回填起止时间；开始和结束各写一次，重复提交拒绝，不校验人的身份或防止拥有文件权限者修改。不要提交原始流水。`report` 保留失败、未完成、缺配对与先后顺序，只从不重叠、双侧质量均过的同人同题配对算两种中位耗时、**逐对**节省秒数和人工动作差（负值照录）。没配对返回 `null`。报告样本数、失败率及顺序偏差；小样本不外推。模型短卡盲评是[另一项研究](OPERATORS.md)，不能代替这里的计时。
