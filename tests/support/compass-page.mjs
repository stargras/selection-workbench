export function compassHtml({day='2026-12-19',begin='2026-12-13'}={}) {
  return `<!doctype html><html lang="zh"><body><div class="userDropDown-fixture"><span class="userName-fixture">甲店</span></div>
    <button role="tab" aria-selected="true">短视频榜</button><button role="tab" aria-selected="true">近7天</button>
    <div class="aurora-cascader">个护家清 / 个人护理 / 全部</div>
    <div class="aurora-picker-range"><input value="${begin}"><input value="${day}"></div>
    <div class="aurora-table-container"><table><thead><tr><th>排名</th><th>商品</th><th>店铺名称</th><th>短视频用户支付金额</th>
    <th>短视频成交件数</th><th>短视频点击次数</th><th>带货视频数</th></tr></thead></table>
    <table><tbody><tr class="aurora-table-row" data-row-key="810001_1"><td><span class="rank-fixture">1</span></td>
    <td>护理用品</td><td>样本卖家</td><td>1.2万-2万</td><td>10-20</td><td>—</td><td>3</td></tr></tbody></table></div>
    <button class="aurora-pagination-item-active">1</button><button class="aurora-pagination-next aurora-pagination-disabled" aria-disabled="true">下一页</button></body></html>`;
}
