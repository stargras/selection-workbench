import { useEffect } from 'react';

import { workbenchAIAdapter } from './ai-adapter';
import RecommendationWorkspace from './RecommendationWorkspace';
import { initWorkbench, workbenchCommand } from './interface';
import { Textarea } from '@client/src/components/ui/textarea';
import './legacy.css';
import './data-ingestion.css';
import { UniversalLink } from '@client/src/lib/link';

const BASE_SNAPSHOT = '{"columns": [], "tables": [], "capturedAt": ""}';

const SelectionWorkbench = () => {
  useEffect(() => {
    const destroyEngine = initWorkbench();
    const unregisterAI = window.WorkbenchAI?.register(workbenchAIAdapter);
    return () => {
      unregisterAI?.();
      destroyEngine();
    };
  }, []);

  return (
    <div className="selection-workbench">
      <svg
        aria-hidden="true"
        style={{ position: 'absolute', width: 0, height: 0, overflow: 'hidden' }}
        xmlns="http://www.w3.org/2000/svg"
      >
        <symbol id="i-scan" viewBox="0 0 24 24"><path d="M4 7V4h3m10 0h3v3m0 10v3h-3M7 20H4v-3M4 12h16" /></symbol>
        <symbol id="i-arrow" viewBox="0 0 24 24"><path d="M5 12h14m-7-7 7 7-7 7" /></symbol>
        <symbol id="i-message" viewBox="0 0 24 24"><path d="M21 11.5a8.4 8.4 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.4 8.4 0 0 1-3.8-.9L3 21l1.9-5.7a8.4 8.4 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.4 8.4 0 0 1 3.8-.9h.5a8.5 8.5 0 0 1 8 8v.5z" /></symbol>
        <symbol id="i-upload" viewBox="0 0 24 24"><path d="M12 16V4m-5 5 5-5 5 5M4 16v4h16v-4" /></symbol>
        <symbol id="i-package" viewBox="0 0 24 24"><path d="m21 8-9-5-9 5v8l9 5 9-5Zm-18 0 9 5 9-5m-9 5v8M7.5 5.5l9 5" /></symbol>
      </svg>
      <RecommendationWorkspace />
      <div id="workbench-data-legacy" className="frame legacy-data-workspace" hidden inert>
        <header className="bar" hidden inert>
          <div className="brand"><span className="logo"><svg aria-hidden="true"><use href="#i-scan" /></svg></span>商家选品工作台</div>
          <div className="bar-right">
            <button id="wizard-library-entry" type="button" className="btn small">选品记录</button>
            <span className="top-status"><span className="dot" />浏览器内运行</span>
            <span className="version mono">逻辑 v0.3</span>
          </div>
        </header>

        <nav id="wizard-top" className="wizard-top" aria-label="选品三步流程" hidden inert>
          <button type="button" className="wizard-tab" id="wizard-tab-1" data-step="1" aria-current="step">
            <span className="wizard-tab-index">1</span>
            <span className="wizard-tab-text"><b>准备数据</b><small id="wizard-tab-state-1">待载入数据</small></span>
          </button>
          <button type="button" className="wizard-tab" id="wizard-tab-2" data-step="2">
            <span className="wizard-tab-index">2</span>
            <span className="wizard-tab-text"><b>挑选候选</b><small id="wizard-tab-state-2">待生成候选</small></span>
          </button>
          <button type="button" className="wizard-tab" id="wizard-tab-3" data-step="3">
            <span className="wizard-tab-index">3</span>
            <span className="wizard-tab-text"><b>深挖与决定</b><small id="wizard-tab-state-3">前置：先勾选候选</small></span>
          </button>
        </nav>
        <header className="wizard-heading" hidden inert>
          <h2 id="wizard-title" tabIndex={-1}>准备数据</h2>
          <p id="wizard-goal" className="sub" />
          <p id="wizard-status" className="wizard-status" role="status" aria-live="polite" />
        </header>

        <div id="input-view">
          <section id="wb-step-1" className="wizard-panel" data-wizard-step="1" aria-labelledby="wizard-title">
            <div className="provenance" hidden inert>
              <h3 id="data-title">商品数据</h3>
              <span className="pill" id="data-badge">尚未导入</span>
              <p className="subtle" id="data-description" />
            </div>
            <div>
              <div hidden inert aria-hidden="true">
                <button id="snapshot-load" type="button" hidden className="btn">载入最近测试</button>
                <button id="enterprise-load" type="button" className="btn" hidden>加载企业授权数据</button>
                <button id="demo" type="button" className="btn">虚构演示</button>
                <button id="remove" type="button" className="btn ghost" hidden>移除数据</button>
              </div>
              <span id="snapshot-origin" hidden />
              <details className="data-help csv-paste-panel">
                <summary>粘贴CSV</summary>
                <Textarea id="csv-paste" rows={6} spellCheck={false} placeholder="CSV文本" aria-label="粘贴CSV" />
                <div className="controls">
                  <button id="csv-paste-sample" type="button" className="btn small">填入 4 条分档验收样例（虚构）</button>
                  <button id="csv-paste-preview" type="button" className="btn small">预览解析</button>
                  <button id="csv-paste-confirm" type="button" className="btn primary small" disabled>确认载入</button>
                </div>
                <p id="csv-paste-note" className="note" role="status" />
                <div id="csv-paste-summary" className="csv-paste-summary" hidden />
              </details>
            </div>

            <details className="data-help wizard-reconcile" id="data-reconcile" hidden inert>
              <summary>核对与补充</summary>
              <div id="coverage-summary" className="coverage-summary" />
              <details className="data-help" id="supplement-panel">
                <summary>按商品 ID 补数</summary>
                <form id="supplement-form" className="supplement-form">
                  <div className="field"><label htmlFor="supp-product">补录商品（产品 ID）</label><select id="supp-product" /><button id="v03-product-open" type="button" className="btn small">选品证据与客户报价</button></div>
                  <div className="row">
                    <div className="field" hidden><label htmlFor="supp-commission">佣金比例</label><input id="supp-commission" /></div>
                    <div className="field"><label htmlFor="supp-review">好评率</label><input id="supp-review" /></div>
                  </div>
                  <div className="row">
                    <div className="field"><label htmlFor="supp-influencer">在售达人数</label><input id="supp-influencer" type="number" /></div>
                    <div className="field"><label htmlFor="supp-series">3–7 日销量序列</label><input id="supp-series" /></div>
                  </div>
                  <div className="row">
                    <div className="field"><label htmlFor="supp-today">近 24 小时销量（可比口径）</label><input id="supp-today" /></div>
                    <div className="field"><label htmlFor="supp-yesterday">前 24 小时销量（可比口径）</label><input id="supp-yesterday" /></div>
                  </div>
                  <div className="field"><label htmlFor="supp-heat">内容热度 / 视频数说明</label><input id="supp-heat" /></div>
                  <div className="field"><label htmlFor="supp-source">补录来源说明（必填）</label><input id="supp-source" maxLength={120} /></div>
                  <div className="controls"><button className="btn primary small" type="submit">保存补录并更新推荐</button></div>
                  <p id="supp-note" className="note" role="status" />
                  <div id="supp-conflicts" className="supp-conflicts" hidden />
                </form>
                <form id="compare-form" className="supplement-form">
                  <h4>1688 / 抖音直播间 / 拼多多 手工比价证据</h4>
                  <div className="row">
                    <div className="field"><label htmlFor="cmp-product">比价商品（产品 ID）</label><select id="cmp-product" /></div>
                    <div className="field"><label htmlFor="cmp-platform">平台</label><select id="cmp-platform"><option value="1688">1688 同款拿货价</option><option value="douyin_live">抖音直播间爆款比价</option><option value="pdd">拼多多同需求同款</option></select></div>
                  </div>
                  <div className="row">
                    <div className="field"><label htmlFor="cmp-price">价格（元）</label><input id="cmp-price" type="number" min="0" step=".01" placeholder="待核" /></div>
                    <div className="field"><label htmlFor="cmp-date">采集日期</label><input id="cmp-date" placeholder="待核" /></div>
                  </div>
                  <div className="row">
                    <div className="field"><label htmlFor="cmp-spec">规格</label><input id="cmp-spec" placeholder="待核" /></div>
                    <div className="field"><label htmlFor="cmp-url">证据链接</label><input id="cmp-url" /></div>
                  </div>
                  <div className="field"><label htmlFor="cmp-note-text">证据备注</label><input id="cmp-note-text" maxLength={200} /></div>
                  <div className="controls"><button className="btn small" type="submit">保存比价证据</button></div>
                  <p id="cmp-note" className="note" role="status" />
                </form>
              </details>
              <details className="data-help">
                <summary>CSV 格式和类目别名</summary>
                <div className="controls"><button id="template" className="btn small" type="button">下载 CSV 模板</button></div>
                <form id="alias-form"><label htmlFor="aliases" className="subtle">类目别名（别名=现有类目）</label><textarea id="aliases" maxLength={2500} rows={2} /><button className="btn small" type="submit">保存别名</button><p id="alias-note" className="note" role="status" hidden /></form>
              </details>
            </details>

          </section>

          <section id="wb-step-2" className="wizard-panel" data-wizard-step="2" aria-labelledby="wizard-title" hidden inert>
            <div className="wizard-seg" role="tablist" aria-label="需求录入方式（互斥）">
              <button type="button" role="tab" id="req-mode-manual" className="btn small" aria-pressed="true">手动筛选条件</button>
              <button type="button" role="tab" id="req-mode-nl" className="btn small" aria-pressed="false">自然语言描述</button>
            </div>

            <div id="req-pane-manual">
              <section className="card" aria-labelledby="fields-title">
                <header className="card-head"><div className="section-title"><h2 id="fields-title">筛选字段</h2></div></header>
                <form id="filters" noValidate onSubmit={(event) => { event.preventDefault(); workbenchCommand.submitFilters(); }}>
                  <div className="field">
                    <div className="field-top"><label htmlFor="category">所属类目</label><span id="mark-category" className="mark" /></div>
                    <select id="category"><option value="">类目不限</option></select>
                  </div>
                  <div className="field" role="group" aria-label="客单价范围">
                    <div className="field-top"><span>客单价范围</span><span id="mark-price" className="mark" /></div>
                    <div className="row">
                      <div className="unit-input"><input id="min" aria-label="最低客单价（元）" type="number" min="0" step=".01" placeholder="最低价" /><span>元</span></div>
                      <div className="unit-input"><input id="max" aria-label="最高客单价（元）" type="number" min="0" step=".01" placeholder="最高价" /><span>元</span></div>
                    </div>
                  </div>
                  <div className="field">
                    <div className="field-top"><label htmlFor="time">上架时间</label><span id="mark-time" className="mark" /></div>
                    <select id="time"><option value="">上架时间不限</option><option value="7">近 7 天</option><option value="14">近 14 天</option><option value="30">近 30 天</option><option value="90">近 90 天</option><option value="custom">自定义日期</option></select>
                    <div id="dates" className="row" hidden><input id="from" aria-label="最早上架日期" type="date" /><input id="to" aria-label="最晚上架日期" type="date" /></div>
                    <p id="range-preview" className="subtle" hidden />
                    <p id="time-guide" className="subtle" />
                  </div>
                  <details className="advanced" id="advanced">
                    <summary>更多筛选：渠道、视频表现、历史决策</summary>
                    <div className="row">
                      <div className="field"><div className="field-top"><label htmlFor="source">选品来源</label><span className="mark" id="mark-source" /></div><select id="source"><option value="">来源不限</option></select></div>
                      <div className="field"><div className="field-top"><label htmlFor="recordDays">选品日期</label><span className="mark" id="mark-recordDays" /></div><select id="recordDays"><option value="">日期不限</option><option value="7">近 7 天</option><option value="14">近 14 天</option><option value="30">近 30 天</option></select></div>
                      <div className="field"><div className="field-top"><label htmlFor="videoQty">近7天视频销量下限</label><span className="mark" id="mark-videoQty" /></div><input id="videoQty" type="number" min="0" step="1" placeholder="件" /></div>
                      <div className="field"><div className="field-top"><label htmlFor="videoGmv">近7天视频销售额下限</label><span className="mark" id="mark-videoGmv" /></div><input id="videoGmv" type="number" min="0" step=".01" placeholder="元" /></div>
                      <div className="field"><div className="field-top"><label htmlFor="decision">原表决策</label><span className="mark" id="mark-decision" /></div><select id="decision"><option value="">状态不限</option><option value="picked">原表已选中</option><option value="rejected">原表未选中</option><option value="pending">原表未填写</option><option value="other">原表其他状态</option></select></div>
                      <div className="field"><div className="field-top"><label htmlFor="store">店铺名称含</label><span className="mark" id="mark-store" /></div><input id="store" maxLength={80} /></div>
                    </div>
                    <label className="tick subtle"><input type="checkbox" id="excludeFlagship" /><span>排除品牌旗舰店</span></label>
                    <label className="tick subtle"><input type="checkbox" id="includeBand" /><span>待核价候选</span></label>
                  </details>
                </form>
              </section>
            </div>

            <div id="req-pane-nl" hidden inert>
              <section className="card" aria-labelledby="intent-title">
                <header className="card-head"><div className="section-title"><h2 id="intent-title">描述选品需求</h2></div></header>
                <form id="intent-form" className="composer">
                  <textarea id="intent" aria-label="描述选品需求" rows={3} maxLength={500} />
                  <div className="controls"><button className="btn primary" type="submit">规则解析 <svg aria-hidden="true"><use href="#i-arrow" /></svg></button><button id="ai-intent" className="btn" type="button" disabled>AI 理解需求</button></div>
                  <p id="ai-intent-note" className="note" role="status" />
                </form>
                <div className="examples" aria-label="试用示例"><button className="btn small" type="button" data-example="来源蝉妈妈，近7天视频销量至少2500件">蝉妈妈 · 近7天视频销量</button><button className="btn small" type="button" data-example="来源罗盘，选品日期近7天">罗盘 · 近7天选品记录</button><button className="btn small" type="button" data-example="想找最近卖得好的商品，别太贵">澄清销量和价格</button></div>
                <div className="guide" id="guide">
                  <p id="guide-text" className="guide-body" role="status" />
                  <div id="guide-options" className="controls" />
                  <form id="answer-form" hidden><input id="answer" aria-label="补充当前条件" maxLength={80} /><button className="btn" type="submit">应用</button></form>
                  <p id="answer-note" className="note" role="status" hidden />
                  <p id="guide-extra" className="subtle extra" hidden />
                </div>
              </section>
            </div>

            <section className="card rule-mode-section reveal" aria-labelledby="rule-mode-title">
              <header className="card-head">
                <div className="section-title"><h2 id="rule-mode-title">选品规则模式</h2></div>
                <span id="rule-version" className="pill" />
              </header>
              <div id="rule-mode-tabs" className="rule-mode-tabs" role="tablist" aria-label="选品规则模式">
                <button type="button" role="tab" id="rule-tab-basic" className="btn" data-rule-mode="basic" aria-pressed="true">基础筛选</button>
                <button type="button" role="tab" id="rule-tab-potential" className="btn" data-rule-mode="potential" aria-pressed="false">潜力线索</button>
                <button type="button" role="tab" id="rule-tab-hit" className="btn" data-rule-mode="hit" aria-pressed="false">跟款线索</button>
              </div>
              <div className="controls">
                <button type="button" id="rule-config-open" className="btn small" hidden>调整规则（阈值与词表）</button>
                <span id="rule-mode-note" className="subtle" />
              </div>
            </section>
            <section className="card query-panel" aria-labelledby="query-title">
              <header className="section-head"><div><h2 id="query-title">当前查询条件</h2><p id="query-batch" className="sub" /></div><label className="subtle query-count" htmlFor="candidate-limit">每批候选上限 <select id="candidate-limit" defaultValue="8"><option value="7">7 款</option><option value="8">8 款</option><option value="10">10 款</option><option value="12">12 款</option></select></label></header>
              <div id="conditions" className="conditions" aria-label="当前筛选条件" />
              <div className="controls"><button id="run" hidden className="btn primary" form="filters" type="submit" onClick={(event) => { event.preventDefault(); workbenchCommand.submitFilters(); }}>确认并筛选 <svg aria-hidden="true"><use href="#i-arrow" /></svg></button><button id="copy" className="btn" type="button">复制查询条件</button><button id="clear" className="btn ghost" type="button">清空条件</button></div>
              <p className="note" id="field-note" role="status" />
              <div className="field">
                <p id="price-coverage" className="subtle" />
              </div>
              <button type="button" id="remove-missing" className="btn small" hidden>移除缺失字段对应的条件</button>
              <textarea id="copy-text" aria-label="可手动复制的筛选条件" rows={4} readOnly hidden />
            </section>
          </section>

          <section id="wb-step-3-candidates" className="wizard-subpanel" aria-labelledby="wizard-title">
            <section className="results reveal" aria-labelledby="result-title">
              <header className="section-head"><h2 id="result-title">筛选候选</h2><span id="count" className="pill">等待筛选</span></header>
              <div id="rule-verdict-stats" className="result-stats" hidden />
              <div className="controls" id="rule-detail-actions" hidden>
                <button type="button" id="rule-show-reject" className="btn small">查看线索明细</button>
                <button type="button" id="rule-show-unavailable" className="btn small">查看数据不可用明细</button>
              </div>
              <p id="result-summary" className="sub" role="status" />
              <div id="result-stats" className="result-stats" hidden />
              <div className="flow-note"><span id="picked-status" className="subtle" role="status">已勾选 0 款</span></div>
              <div id="empty" className="empty"><svg aria-hidden="true"><use href="#i-package" /></svg><h3 id="empty-title">暂无筛选结果</h3><p id="empty-text" className="subtle" /></div>
              <div id="goods" className="goods" />
              <button id="more" className="btn" style={{ marginTop: '12px' }} type="button" hidden>显示更多</button>
            </section>
          </section>
        </div>

        <section id="output-view" className="wizard-panel" data-wizard-step="3" aria-labelledby="output-title" hidden inert>
          <header className="section-head"><div className="section-title"><h2 id="output-title" tabIndex={-1}>产品洞察</h2></div><div className="controls"><button id="back-input" className="btn small" type="button">返回候选</button><button id="export-review" className="btn small" type="button" disabled>导出自检记录</button></div></header>
          <p id="output-summary" className="sub" role="status" />
          <div id="output-stats" className="result-stats" hidden />
          <div id="output-empty" className="empty"><h3>还没有勾选商品</h3></div>
          <section id="work-summary" className="analysis-panel work-summary" aria-labelledby="work-summary-title" hidden>
            <h3 id="work-summary-title">豆包工作 · 横向分析建议</h3><p id="work-summary-text" />
          </section>
          <div id="deep-focus" />
          <details className="data-help wizard-aux" id="deep-full-details">
            <summary>原始商品详情</summary>
            <div id="picked-goods" className="goods" />
          </details>
          <details className="data-help wizard-aux" id="deep-ai">
            <summary>AI 辅助分析</summary>
            <div id="work-toolbar" hidden>
              <div><strong>豆包工作 · AI 选品分析</strong><p id="work-status" className="subtle" /></div>
              <button id="work-open" className="btn primary small" type="button" aria-haspopup="dialog">用豆包工作分析</button>
            </div>
          </details>
          <details className="data-help wizard-aux" id="deep-charts">
            <summary>对比图表</summary>
            <div id="insight-visuals" className="insight-visuals" hidden>
              <div id="result-charts" className="chart-grid" hidden>
                <section className="analysis-panel" aria-labelledby="star-title">
                  <div className="chart-label"><h3 id="star-title">3D 商品星图</h3></div>
                  <div className="star-settings">
                    <label className="chart-field subtle" htmlFor="star-mode">维度来源<select id="star-mode" /></label>
                    <label className="chart-field subtle" htmlFor="star-direction">光效方向<select id="star-direction"><option value="high">数值越高越亮</option><option value="low">数值越低越亮</option></select></label>
                  </div>
                  <div className="star-fields">
                    <label className="chart-field subtle" htmlFor="star-axis-x">X 轴<select id="star-axis-x" /></label>
                    <label className="chart-field subtle" htmlFor="star-axis-y">Y 轴<select id="star-axis-y" /></label>
                    <label className="chart-field subtle" htmlFor="star-axis-z">Z 轴<select id="star-axis-z" /></label>
                    <label className="chart-field subtle" htmlFor="star-glow">光效指标<select id="star-glow" /></label>
                  </div>
                  <div className="star-stage">
                    <canvas id="star-canvas" tabIndex={0} aria-label="可交互的三维商品散点图" aria-describedby="star-controls-help star-status" />
                    <div className="star-legend" aria-hidden="true"><span id="star-scene-count" /><span className="star-key">弱 <i /> 强</span></div>
                    <p id="star-empty" className="star-empty" hidden />
                  </div>
                  <div className="star-actions" aria-label="星图操作">
                    <button id="star-orbit" className="btn small" type="button" aria-pressed="true">旋转</button>
                    <button id="star-pan" className="btn small" type="button" aria-pressed="false">平移</button>
                    <button id="star-minus" className="btn small" type="button" aria-label="缩小星图">−</button>
                    <button id="star-plus" className="btn small" type="button" aria-label="放大星图">+</button>
                    <button id="star-reset" className="btn small" type="button">重置视角</button>
                  </div>
                  <p id="star-controls-help" className="subtle" />
                  <div className="star-clusters">
                    <label className="tick subtle"><input id="star-links" type="checkbox" defaultChecked />相近组连线</label>
                    <label className="subtle" htmlFor="star-threshold">距离阈值 <input id="star-threshold" type="range" min="2" max="50" defaultValue="18" /><output id="star-threshold-value" htmlFor="star-threshold">18</output></label>
                  </div>
                  <p id="star-status" className="subtle" role="status" />
                  <label className="chart-field subtle" htmlFor="star-item">查看商品与近邻（可点图选中）<select id="star-item" /></label>
                  <div id="star-detail" className="star-detail" hidden>
                    <strong id="star-item-title" />
                    <dl id="star-values" className="facts" />
                    <p id="star-near-title" className="subtle" />
                    <div id="star-near" className="star-near" />
                    <button id="star-open-single" className="btn small" type="button">打开单品分析</button>
                  </div>
                  <p id="star-help" className="chart-help" />
                </section>
                <section className="analysis-panel" aria-labelledby="comparison-title">
                  <div className="chart-label"><h3 id="comparison-title">自选横向对比</h3></div>
                  <label className="chart-field subtle" htmlFor="bar-metric">对比指标<select id="bar-metric" /></label>
                  <button className="btn small" type="button" id="bar-fill">选有该指标的商品</button>
                  <div id="bar-selection" className="chart-legend" aria-label="已加入对比的商品" />
                  <p id="comparison-status" className="subtle" role="status" />
                  <div id="bar-plot" className="chart-bars" />
                  <p id="bar-insight" className="advantage" hidden />
                  <p id="bar-help" className="chart-help" />
                </section>
              </div>
            </div>
          </details>
        </section>

        <section id="library-view" className="wizard-panel wizard-subpanel" data-wizard-step="3" aria-labelledby="library-title" hidden inert>
          <header className="section-head"><h2 id="library-title" tabIndex={-1}>保存决定</h2><button id="export-decisions" className="btn small" type="button" disabled>导出决策记录</button></header>
          <div id="decision-workbench" />
          <details className="data-help" id="decision-record-details">
            <summary>查看选品记录（个人选品库 / 反馈历史）</summary>
            <p id="library-status" className="note" role="status" />
            <div id="library-list" />
            <button id="library-record-back" className="btn small" type="button">返回原步骤</button>
          </details>
        </section>

        <footer id="wizard-footer" className="wizard-footer" hidden inert>
          <button id="wizard-back" type="button" className="btn">上一步</button>
          <div className="wizard-footer-right">
            <p id="wizard-footer-note" className="subtle" role="status" aria-live="polite" />
            <button id="wizard-primary" type="button" className="btn primary" />
          </div>
        </footer>

      </div>

        <dialog id="library-record-dialog" aria-labelledby="library-record-title">
          <div className="review-head"><div><h2 id="library-record-title">个人选品库 / 反馈历史</h2></div><button className="btn ghost" type="button" id="library-record-close">关闭</button></div>
          <p id="record-dialog-status" className="note" role="status" />
          <div className="controls"><button id="record-dialog-export" className="btn small" type="button" disabled>导出决策记录</button></div>
          <div id="record-dialog-list" />
        </dialog>
        <dialog id="single-dialog" aria-labelledby="single-title">
          <div className="review-head"><div><h2 id="single-title">商品</h2></div><button className="btn ghost" type="button" id="single-close">关闭</button></div>
          <p id="single-context" className="subtle" />
          <div id="single-details" className="single-details" />
          <div className="controls"><button id="single-review" className="btn primary" type="button">打开自检</button></div>
        </dialog>
        <dialog id="five-dim-dialog" aria-labelledby="five-dim-title">
          <div className="review-head"><div><h2 id="five-dim-title">证据与待核评分</h2></div><button className="btn ghost" type="button" id="five-dim-close">关闭</button></div>
          <p id="five-dim-product" className="subtle" />
          <div id="five-dim-initial" className="five-dim-initial" />
          <form id="five-dim-form" noValidate>
            <div id="five-dim-rows" />
            <div className="controls">
              <button className="btn primary" type="submit">保存五维评分与证据</button>
              <button className="btn ghost" type="button" id="five-dim-clear">清除该商品五维记录</button>
            </div>
            <div id="five-dim-clear-confirm" className="inline-confirm" hidden>
              <p className="warn">确认仅删除当前商品的五维草稿分、有效分与证据（不影响其他商品，也不动决策记录）？</p>
              <div className="controls"><button className="btn small" type="button" id="five-dim-clear-yes">确认清除</button><button className="btn small ghost" type="button" id="five-dim-clear-no">取消</button></div>
            </div>
            <p id="five-dim-note" className="note" role="status" />
            <p id="five-dim-message" className="note" role="status" />
          </form>
        </dialog>
        <dialog id="decision-dialog" aria-labelledby="decision-title">
          <div className="review-head"><div><h2 id="decision-title">记录选品决定</h2></div><button className="btn ghost" type="button" id="decision-close">关闭</button></div>
          <p id="decision-product" className="subtle" />
          <form id="decision-form" className="work-form" noValidate>
            <label className="chart-field">决定<select id="decision-choice"><option value="候选">候选</option><option value="待报价">待报价</option><option value="待复核">待复核</option><option value="已报价待算 ROI">已报价待算 ROI</option><option value="可上线">可上线</option><option value="暂不做">暂不做</option></select></label>
            <label className="chart-field">原因（必填）<textarea id="decision-reason" rows={3} maxLength={600} /></label>
            <p id="decision-message" className="note" role="status" />
            <div className="controls">
              <button className="btn primary" type="submit">保存决策</button>
              <button className="btn ghost" type="button" id="decision-delete">删除该商品决策记录</button>
            </div>
            <div id="decision-delete-confirm" className="inline-confirm" hidden>
              <p className="warn">确认仅删除当前商品的决策及其全部历史修改记录（不影响其他商品，也不动五维记录）？</p>
              <div className="controls"><button className="btn small" type="button" id="decision-delete-yes">确认删除</button><button className="btn small ghost" type="button" id="decision-delete-no">取消</button></div>
            </div>
          </form>
        </dialog>
        <dialog id="review-dialog" aria-labelledby="review-title">
          <div className="review-head"><div><h2 id="review-title">核对候选</h2></div><button className="btn ghost" type="button" id="review-close">关闭</button></div>
          <form id="review-form">
            <div id="review-list" className="review-list" />
            <label htmlFor="review-note">复核备注／下一步</label>
            <textarea id="review-note" rows={3} maxLength={1200} />
            <p className="note" id="review-message" role="status" />
            <div className="controls review-actions"><button className="btn primary" type="submit" value="review">保存自检</button><button className="btn" type="submit" value="test">标为自检已核实</button><button className="btn" type="submit" value="hold">标为暂缓</button></div>
          </form>
        </dialog>
        <dialog id="work-dialog" aria-labelledby="work-title">
          <div className="review-head"><div><h2 id="work-title">用豆包工作分析</h2></div><button className="btn ghost" type="button" id="work-close">关闭</button></div>
          <p id="work-scope" className="subtle" />
          <form className="work-form" id="work-form">
            <div className="work-step">
              <label htmlFor="work-prompt"><strong>分析任务</strong></label>
              <label className="tick subtle"><input id="work-include-names" type="checkbox" />在任务中包含商品名</label>
              <textarea id="work-prompt" rows={5} readOnly spellCheck={false} />
              <div className="controls"><button className="btn small" id="work-copy" type="button">复制分析任务</button><UniversalLink className="btn small" to="https://www.doubao.com/chat/" target="_blank" rel="noopener noreferrer">打开豆包，在「工作」中新建任务 ↗</UniversalLink></div>
              <button id="ai-analysis" className="btn" type="button" disabled>用已配置模型分析并导回</button>
              <p id="ai-analysis-note" className="note" role="status" />
              <p id="work-copy-note" className="note" role="status" />
            </div>
            <div className="work-step">
              <label htmlFor="work-response"><strong>JSON结果</strong></label>
              <textarea id="work-response" rows={5} maxLength={500000} spellCheck={false} placeholder="粘贴 JSON 结果" />
              <p id="work-import-note" className="note" role="status" />
              <button className="btn primary" type="submit">导入分析结果</button>
            </div>
          </form>
        </dialog>
        <dialog id="rule-config-dialog" aria-labelledby="rule-config-title">
          <div className="review-head"><div><h2 id="rule-config-title">规则阈值与词表</h2></div><button className="btn ghost" type="button" id="rule-config-close">关闭</button></div>
          <p id="rule-config-meta" className="subtle" />
          <div id="rule-config-validation" className="note" role="status" />
          <div id="rule-config-body" className="rule-config-body" />
          <div className="controls">
            <button className="btn primary" type="button" id="rule-config-save">保存并应用</button>
            <button className="btn" type="button" id="rule-config-reset">恢复默认（原文初始值）</button>
          </div>
        </dialog>
        <dialog id="rule-detail-dialog" aria-labelledby="rule-detail-title">
          <div className="review-head"><div><h2 id="rule-detail-title">分档明细</h2></div><button className="btn ghost" type="button" id="rule-detail-close">关闭</button></div>
          <p id="rule-detail-summary" className="subtle" />
          <div id="rule-detail-body" className="rule-detail-body" />
        </dialog>
        <noscript>请使用启用了 JavaScript 的浏览器打开选品工作台。</noscript>
      <script
        type="application/json"
        id="base-snapshot"
        dangerouslySetInnerHTML={{ __html: BASE_SNAPSHOT }}
      />
    </div>
  );
};

export default SelectionWorkbench;
