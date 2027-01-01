import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Check, Copy, Plus, Sparkles } from 'lucide-react';
import { askSelectionModel } from './ai-adapter';
import { recommendWithAI, type AiPick, type AiSelection, type Conversation } from './ai-selection';
import { inquiryFor, lensLabels } from './ai-judgment';
import RecommendationProductCard from './RecommendationProductCard';
import { loadHistory, observations, observationsFromCsv, saveHistory, type HistoryAnswer } from './ai-history';
import { productKey, type Candidate, type Conditions } from './recommendation-model';
type Props = {
  items: Candidate[];
  conditions: Conditions;
  batch: number;
  data: any;
  poolKeys: Set<string>;
  openData: () => void;
  openItem: (pick: AiPick, conditions: Conditions) => void;
  add: (pick: AiPick, conditions: Conditions) => void;
};
function HistoryTable({ history }: {
  history: HistoryAnswer;
}) {
  const unit = history.metric === 'gmv' ? '元' : '件';
  return <div className="rec-ai-history"><strong>{history.period.begin} 至 {history.period.end} · {history.metric === 'gmv' ? '短视频支付金额' : '短视频成交件数'}</strong>
    {history.groups.map(g => <section key={g.source + '/' + g.zone}><p>{g.source} · {g.zone}</p>
      <table><thead><tr><th>类目</th><th>观察区间（{unit}）</th><th>商品数</th><th>有效日期</th></tr></thead><tbody>
        {g.categories.map(c => <tr key={c.category}><td>{c.category}</td><td>{c.lo.toLocaleString()}{c.hi === c.lo ? '' : '–' + c.hi.toLocaleString()}{c.missing > 0 ? '（部分缺数）' : ''}</td><td>{c.count}</td><td>{c.days} 天</td></tr>)}
      </tbody></table></section>)}</div>;
}
type Turn = {
  query: string;
  result: AiSelection;
};
export default function AiSelectionPanel({ items, conditions, batch, data, poolKeys, openData, openItem, add }: Props) {
  const [query, setQuery] = useState(''), [turns, setTurns] = useState<Turn[]>([]);
  const [progress, setProgress] = useState(''), [error, setError] = useState(''), [archiveNotice, setArchiveNotice] = useState('');
  const [copied, setCopied] = useState(''), [inquiries, setInquiries] = useState<Record<string, string>>({});
  const [isImporting, setIsImporting] = useState(false);
  const undoImport = useRef<null | (() => Promise<void>)>(null);
  const file = useRef<HTMLInputElement>(null), active = useRef<AbortController | null>(null);
  const last = turns.at(-1), scope = JSON.stringify([batch, conditions]);
  const conversation = useRef<Conversation | undefined>(undefined);
  useEffect(() => {
    active.current?.abort();
    active.current = null;
    conversation.current = undefined;
    setTurns([]);
    setProgress('');
    setError('');
    setInquiries({});
    setCopied('');
    return () => { active.current?.abort(); active.current = null; };
  }, [scope]);
  useEffect(() => {
    let live = true;
    if (data && (data.mode === 'import' || data.mode === 'csv' || data.mode === 'enterprise')) {
      saveHistory(observations(data.rows ?? [])).catch(() => {
        if (live)
          setArchiveNotice('本批历史未保存');
      });
    }
    return () => { live = false; };
  }, [data]);
  function reset() {
    active.current?.abort();
    active.current = null;
    conversation.current = undefined;
    setTurns([]);
    setQuery('');
    setProgress('');
    setError('');
    setCopied('');
    setInquiries({});
  }
  async function submit(e: FormEvent) {
    e.preventDefault();
    const question = query.trim();
    if (!question || active.current || isImporting)
      return;
    const controller = new AbortController();
    active.current = controller;
    setError('');
    setCopied('');
    setProgress('正在理解问题…');
    try {
      const result = await recommendWithAI(question, items, conditions, askSelectionModel, controller.signal, setProgress, { previous: conversation.current, loadHistory });
      if (active.current !== controller)
        return;
      conversation.current = result.conversation;
      setTurns(old => [...old, { query: question, result }]);
      setQuery('');
      setInquiries({});
    }
    catch (cause) {
      if (active.current === controller && !controller.signal.aborted) {
        const message = cause instanceof Error ? cause.message : 'AI 暂时未完成分析，请重试。';
        setError(message.startsWith('AI 返回的内容无法与本批商品核对') ? '有商品或指标未能核实' : message);
      }
    }
    finally {
      if (active.current === controller) {
        active.current = null;
        setProgress('');
      }
    }
  }
  async function importHistory(files: FileList | null) {
    if (!files?.length)
      return;
    setIsImporting(true);
    setError('');
    setArchiveNotice('');
    try {
      const records = (await Promise.all(Array.from(files).map(async (f) => observationsFromCsv(await f.text(), f.name)))).flat();
      undoImport.current = await saveHistory(records, true);
      setArchiveNotice('已在此浏览器保存 ' + new Set(records.map(r => r.key)).size + ' 条历史商品记录。');
    }
    catch (e) {
      setError(e instanceof Error ? e.message : '历史 CSV 导入失败。');
    }
    finally {
      if (file.current)
        file.current.value = '';
      setIsImporting(false);
    }
  }
  async function askInquiry(pick: AiPick, key: string) {
    if (active.current)
      return;
    const controller = new AbortController();
    active.current = controller;
    setError('');
    setProgress('正在起草询价…');
    try {
      const draft = await inquiryFor(pick, askSelectionModel, controller.signal);
      if (active.current === controller)
        setInquiries(prev => ({ ...prev, [key]: draft }));
    }
    catch (e) {
      if (active.current === controller && !controller.signal.aborted)
        setError(e instanceof Error ? e.message : '询价生成失败。');
    }
    finally {
      if (active.current === controller) {
        active.current = null;
        setProgress('');
      }
    }
  }
  async function copy(value: string, key: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(key);
    }
    catch {
      setError('当前浏览器无法复制，可直接选中文字复制。');
    }
  }
  function productCards(turn: Turn, turnIndex: number) {
    if (!turn.result.picks.length) return null;
    return <div className="rec-ai-cards">{turn.result.picks.map((pick, index) => {
      const key = productKey(pick.item.row);
      const actionKey = turnIndex + '/' + key;
      const saved = poolKeys.has(key);
      return <RecommendationProductCard key={key} item={pick.item} window={pick.window} position={index + 1}
        inPool={saved} onDetails={() => openItem(pick, turn.result.conditions)}>
        <div className="rec-ai-judgment">
          <div className="rec-ai-verdict">
            <details className="rec-ai-score" data-alternative={!!pick.alternative}>
              <summary><strong>推荐指数 {pick.index.total}</strong><span>/100</span></summary>
              <dl>{pick.index.parts.map(part => <div key={part.label}>
                <dt>{part.label} <strong>{part.points}/{part.max}</strong></dt><dd>{part.detail}</dd>
              </div>)}</dl>
            </details>
            {pick.alternative && <strong className="rec-ai-alternative">相近备选</strong>}
            <strong className="rec-ai-decision" data-decision={pick.decision}>{pick.decision}</strong>
            <span>{pick.period}</span>
          </div>
          {pick.alternative && <dl className="rec-ai-differences">
            <div><dt>相近之处</dt><dd>{pick.alternative.overlap}</dd></div>
            <div><dt>需求差距</dt><dd>{pick.alternative.gap}</dd></div>
          </dl>}
          <p className="rec-ai-reason">{pick.reason}</p>
          <dl className="rec-ai-lenses">{pick.perspectives.map(view => <div key={view.lens}>
            <dt>{lensLabels[view.lens]}</dt>
            <dd><p>{view.finding}</p><p className="rec-ai-verify">{view.verify}</p></dd>
          </div>)}</dl>
          <p className="rec-ai-next"><strong>优先验证</strong> {pick.nextStep}</p>
          {pick.evidence.length > 0 && <details className="rec-ai-sources"><summary>查看判断依据（{pick.evidence.length}）</summary>
            <ul>{pick.evidence.map(line => <li key={line}>{line}</li>)}</ul></details>}
          <div className="rec-ai-actions">
            <button className="rec-secondary" type="button" disabled={saved} onClick={() => add(pick, turn.result.conditions)}>
              {saved ? <Check /> : <Plus />}{saved ? '已在小盘' : '加入小盘'}</button>
            <button className="rec-secondary" type="button" onClick={() => void copy(pick.analysis, actionKey)}>
              <Copy />{copied === actionKey ? '已复制' : '复制运营判断'}</button>
            {!inquiries[actionKey] && <button className="rec-secondary" type="button" disabled={!!progress}
              onClick={() => void askInquiry(pick, actionKey)}>生成询价话术</button>}
          </div>
          {inquiries[actionKey] && <div className="rec-ai-inquiry"><p>{inquiries[actionKey]}</p>
            <button className="rec-secondary" type="button" onClick={() => void copy(inquiries[actionKey], actionKey + '-inquiry')}>
              {copied === actionKey + '-inquiry' ? '已复制' : '复制询价话术'}</button></div>}
        </div>
      </RecommendationProductCard>;
    })}</div>;
  }
  return <section className="rec-ai" aria-labelledby="rec-ai-title">
    <h2 id="rec-ai-title"><Sparkles aria-hidden="true" />AI 选品</h2>
    {turns.length > 1 && <details className="rec-ai-past"><summary>之前的问答（{turns.length - 1}）</summary>{turns.slice(0, -1).map((t, i) => <section key={i}><strong>{t.query}</strong><p>{t.result.message} {t.result.directions.join('；')}</p>{t.result.history && <HistoryTable history={t.result.history} />}
      {productCards(t, i)}</section>)}</details>}
    {last && <div className="rec-ai-answer">
      <h3>{last.query}</h3>
      {last.result.history && <HistoryTable history={last.result.history} />}
      <p role="status">{last.result.message || ('符合条件 ' + last.result.eligible + ' 款，本次分析 ' + last.result.picks.length + ' 款。')}</p>
      {last.result.directions.length > 0 && !last.result.history && <details open={!last.result.picks.length}><summary>可关注的方向</summary><ul>{last.result.directions.map(t => <li key={t}>{t}</li>)}</ul></details>}
      {productCards(last, turns.length - 1)}
      {(!items.length || /本批没有|当前批次没有|本批未提供/.test(last.result.message)) && <button className="rec-secondary" type="button" onClick={openData}>载入商品</button>}
    </div>}
    <form onSubmit={submit}>
      <label htmlFor="rec-ai-query">{last ? '继续追问' : '描述你的选品需求'}</label>
      <textarea id="rec-ai-query" rows={2} maxLength={600} value={query} placeholder="选品需求" onChange={e => setQuery(e.target.value)} />
      <div className="rec-ai-controls">
        {progress ? <button className="rec-secondary" type="button" onClick={() => { active.current?.abort(); active.current = null; setProgress(''); }}>取消分析</button> :
          <button className="rec-primary" type="submit" disabled={!query.trim() || isImporting}><Sparkles />{last ? '发送追问' : '开始 AI 选品'}</button>}</div>
    </form>
    <div className="rec-ai-actions">
      <button className="rec-secondary" type="button" disabled={isImporting || !!progress} onClick={() => file.current?.click()}>{isImporting ? '正在导入…' : '导入历史 CSV'}</button>
      <input hidden ref={file} type="file" accept=".csv,text/csv" multiple aria-label="历史榜单 CSV" onChange={e => void importHistory(e.target.files)} />
      {last && <button className="rec-secondary" type="button" onClick={reset}>新问题</button>}
    </div>
    {archiveNotice && <p role="status">{archiveNotice} {undoImport.current && <button type="button" className="rec-secondary" disabled={isImporting || !!progress} onClick={async () => {
      setIsImporting(true);
      try {
        await undoImport.current?.();
        undoImport.current = null;
        setArchiveNotice('已撤销本次历史导入。');
      }
      catch {
        setError('撤销未完成，请重试。');
      }
      finally {
        setIsImporting(false);
      }
    }}>撤销本次导入</button>}</p>}{progress && <p role="status">{progress}</p>}{error && <p role="alert">{error}</p>}
  </section>;
}
