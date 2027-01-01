# 怎样判断“AI 帮了运营”，而不是只判断返回成功

**目的：** 先确认系统交付了可看的内容，再单独回答它是否改变下一步行动。不能把被系统拒绝的报告计为模型增益，也不能拿几个固定样本估算线上采纳率。

## 一分钟复核，不必调用模型

查看[首次实测回执](local-model-run.json)：固定模型名称与权重摘要、逐例规则依据、模型短卡原文、正式报告结果、请求数和耗时。原始输入只用虚构商品、不含账号。输出是模型的实验回答，不是经营建议。未通过的正式报告只记录网关或业务错误，没有保存或伪造缺失正文。六节分节候选是单独登记的离线实验，不上线。

```sh
node scripts/blind-review.mjs make docs/experiments/local-model-run.json ../ballots-short
node scripts/blind-review.mjs score ../ballots-short/facilitator-key.json
```

`make` 只写新目录。`R1.html`、`R2.html` 是两份可离线打开的表格，分别发给两位愿意评审的运营，**不要发送答案映射**。请独立回答后下载各自的 JSON 给发放人；本地网页没有上传功能。拿到答卷后运行：

```sh
node scripts/blind-review.mjs score ../ballots-short/facilitator-key.json response-R1.json response-R2.json
```

同一样本在两人面前的 A/B 位置相反，每人任务顺序随机。共享规则依据不变，隐藏生成方式标签；文字风格或长短仍可能暴露来源，不宣称严格双盲。允许持平、都不采用；每人必须填写下一步动作和依据。错批次、重复评审编号、未完成的答卷均拒绝。评分程序无法核验答题者身份：由发放人确认两人真实、独立且同意。结果保留分歧，不按人头捏造一致率，不默认把答卷入库。

默认对照是“规则／同样规则＋实验短卡”，不能写作正式 AI 报告的运营效果。要比较正式报告，给 `make` 增加 `productionReport`；若无合格输出，会明确拒绝生成无差异选票。候选用 `candidate <候选run.json>`，仅纳入通过原严格校验的样本，并报告纳入与尝试数量。

## 重跑真实推理（可选）

在本机准备 Ollama 及 `qwen2.5vl:7b`、启动其回环服务；安好工作台依赖，先 `npm run build`。不会安装模型，也不读取真实店铺或外部模型密钥。每次传一个不存在的新输出目录。

```sh
npm run eval:local -- --local-live ../my-default-run
npm run eval:candidate -- --local-live ../my-candidate-run
```

用 `WORKBENCH_EVAL_MODEL` 可换已安装模型，但不同权重须另列实验。生成具有随机性；输入冻结不意味着逐字可复现。正式报告走正常生产网关与校验链、可执行原有的一轮局部修正；短卡只作结构检查。分节候选上限每例六次，每次仍受工作台超时限制。具体取舍见[事先登记](protocol.md)。
