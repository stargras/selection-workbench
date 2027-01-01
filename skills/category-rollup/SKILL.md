---
name: category-rollup
description: 当运营要看各类目的月度覆盖率或一段期间的可加总 GMV 时，按口径汇总并列出证据。
---

对已确认范围调用 `review_category_periods` 的 `summarize` 操作。逐类目报告 `observed/expected`；金额上下界都来自不重叠的完整自然月，只有覆盖完整且 basis 相同才可分别相加。`lo=null` 表示不能给总量。报告保留 `refs` 及对应的格子，不能把滚动近三十天当自然月。
