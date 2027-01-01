import { useRef, useState } from 'react';
import type { ChangeEvent } from 'react';
import { CalendarDays, FileText, Trash2 } from 'lucide-react';
import { Button } from '@client/src/components/ui/button';
import { Input } from '@client/src/components/ui/input';
import { Textarea } from '@client/src/components/ui/textarea';
import { Checkbox } from '@client/src/components/ui/checkbox';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@client/src/components/ui/popover';
import { Calendar } from '@client/src/components/ui/calendar';
import { Engine } from './engine';
import { historyError } from './history-api';
import {
  historyFingerprint,
  inspectHistoryData,
  readCsvScopeHints,
  type HistoryDataInspection,
  type HistoryScopeHints,
} from './history-input-model';
import { WINDOW_LABELS } from './collector/collector-types';
import { useHistoryArchive } from './hooks/useHistoryArchive';
import './history-archive.css';

export interface HistoryImportPanelProps {
  onArchived?: () => void;
}

interface ImportRecord {
  key: string;
  fileName: string;
  data: unknown | null;
  inspection: HistoryDataInspection | null;
  fingerprint: string;
  /** Scope columns read from the file itself; still needs operator confirmation. */
  hints: HistoryScopeHints | null;
  error: string;
}

const errorText = (error: unknown): string =>
  error instanceof Error ? error.message : '读取或解析失败';

const toIsoDate = (date: Date): string => {
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
};

const openDate = (value: string): Date | undefined => {
  const match = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return undefined;
  const date = new Date(
    Number(match[1]),
    Number(match[2]) - 1,
    Number(match[3]),
  );
  return Number.isFinite(date.getTime()) ? date : undefined;
};

async function parseSource(
  key: string,
  fileName: string,
  csv: string,
): Promise<ImportRecord> {
  const hints = readCsvScopeHints(csv);
  try {
    const data = Engine.parseCSV(csv, fileName);
    const inspection = inspectHistoryData(data);
    const fingerprint = inspection.observations.length
      ? await historyFingerprint(inspection.observations)
      : '';
    return { key, fileName, data, inspection, fingerprint, hints, error: '' };
  } catch (error) {
    return {
      key,
      fileName,
      data: null,
      inspection: null,
      fingerprint: '',
      hints,
      error: errorText(error),
    };
  }
}

export default function HistoryImportPanel({
  onArchived,
}: HistoryImportPanelProps) {
  const archive = useHistoryArchive();
  const [records, setRecords] = useState<ImportRecord[]>([]);
  const [pasted, setPasted] = useState('');
  const [source, setSource] = useState('');
  const [category, setCategory] = useState('');
  const [boardScope, setBoardScope] = useState('');
  const [definition, setDefinition] = useState('');
  const [timeZone, setTimeZone] = useState('Asia/Shanghai');
  const [currency, setCurrency] = useState('CNY');
  const [businessDate, setBusinessDate] = useState('');
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState<string[]>([]);
  const [failures, setFailures] = useState<string[]>([]);
  const keyCounter = useRef(0);

  const nextKey = (): string => {
    keyCounter.current += 1;
    return `history-source-${keyCounter.current}`;
  };

  const addRecords = (incoming: ImportRecord[]): void => {
    setRecords((prev) => [...prev, ...incoming]);
    setResults([]);
    setFailures([]);
    const hints = incoming.find((record) => record.hints)?.hints;
    if (!hints) return;
    // Prefill from real export columns only; the operator still confirms them.
    if (!source && hints.source) setSource(hints.source);
    if (!category && hints.category) setCategory(hints.category);
    if (!boardScope && hints.boardScope) setBoardScope(hints.boardScope);
    if (!definition && hints.definition) setDefinition(hints.definition);
    if (hints.timeZone) setTimeZone(hints.timeZone);
    if (hints.currency) setCurrency(hints.currency);
    if (!businessDate && hints.businessDate) setBusinessDate(hints.businessDate);
  };

  const onFiles = async (event: ChangeEvent<HTMLInputElement>) => {
    const list = event.target.files ? Array.from(event.target.files) : [];
    event.target.value = '';
    const incoming: ImportRecord[] = [];
    for (const file of list) {
      const key = nextKey();
      let csv = '';
      try {
        csv = await file.text();
      } catch {
        incoming.push({
          key,
          fileName: file.name,
          data: null,
          inspection: null,
          fingerprint: '',
          hints: null,
          error: '浏览器无法读取该本地文件',
        });
        continue;
      }
      incoming.push(await parseSource(key, file.name, csv));
    }
    if (incoming.length) addRecords(incoming);
  };

  const onParsePasted = async (): Promise<void> => {
    const csv = pasted.trim();
    if (!csv) {
      setFailures(['请先粘贴 CSV 文本。']);
      return;
    }
    const key = nextKey();
    const record = await parseSource(key, '粘贴的历史 CSV 文本', csv);
    addRecords([record]);
  };

  const handleCalendars = (date: Date | undefined): void => {
    if (!date) return;
    setBusinessDate(toIsoDate(date));
    setCalendarOpen(false);
  };

  const archivable = records.filter(
    (record) =>
      record.inspection &&
      record.inspection.evidence !== 'synthetic' &&
      record.inspection.observations.length > 0,
  );

  const runImport = async (): Promise<void> => {
    if (!archivable.length) {
      setFailures(['无可归档来源：需含罗盘窗口数据']);
      return;
    }
    setBusy(true);
    setResults([]);
    setFailures([]);
    const done: string[] = [];
    const failed: string[] = [];
    for (const record of archivable) {
      try {
        const outcome = await archive.mutateAsync({
          data: record.data,
          provenance: 'history',
          override: {
            source,
            category,
            boardScope,
            definition,
            timeZone,
            currency,
            businessDate,
            confirmScope: confirmed,
          },
        });
        done.push(
          `${record.fileName}：新增 ${outcome.response.addedSnapshots} 条，重复 ${outcome.response.duplicateSnapshots} 条`,
        );
      } catch (error) {
        failed.push(`${record.fileName}：${historyError(error)}`);
      }
    }
    setResults(done);
    setFailures(failed);
    setBusy(false);
    if (done.length) onArchived?.();
  };

  return (
    <section
      className="history-panel history-import-panel"
      aria-labelledby="history-import-title"
    >
      <div className="history-panel-head">
        <h2 id="history-import-title">历史 CSV 补导</h2>
        <span className="history-chip">独立追加</span>
      </div>

      <div className="history-field">
        <span>本地 CSV 文件</span>
        <Input
          type="file"
          accept=".csv,text/csv"
          multiple
          aria-label="选择历史 CSV 文件"
          onChange={(event) => {
            void onFiles(event);
          }}
        />
      </div>

      <div className="history-field">
        <span>粘贴CSV</span>
        <Textarea
          value={pasted}
          aria-label="粘贴CSV"
          placeholder="CSV文本"
          onChange={(event) => setPasted(event.target.value)}
        />
        <Button
          type="button"
          size="sm"
          className="history-secondary"
          onClick={() => {
            void onParsePasted();
          }}
          disabled={busy}
        >
          <FileText aria-hidden="true" />
          解析粘贴内容
        </Button>
      </div>

      {records.length > 0 && (
        <ul className="history-record-list">
          {records.map((record) => {
            const inspection = record.inspection;
            const duplicates = record.fingerprint
              ? records.filter(
                  (other) =>
                    other.key !== record.key &&
                    other.fingerprint === record.fingerprint,
                ).length
              : 0;
            const blocked =
              !inspection ||
              inspection.evidence === 'synthetic' ||
              inspection.observations.length === 0;
            return (
              <li key={record.key} className="history-record" data-blocked={blocked}>
                <div className="history-record-head">
                  <strong>{record.fileName}</strong>
                  <Button
                    type="button"
                    size="sm"
                    className="history-ghost"
                    aria-label={`移除 ${record.fileName}`}
                    onClick={() =>
                      setRecords((prev) =>
                        prev.filter((item) => item.key !== record.key),
                      )
                    }
                  >
                    <Trash2 aria-hidden="true" />
                  </Button>
                </div>
                {record.error ? (
                  <p className="history-record-error" role="alert">
                    解析失败：{record.error}
                  </p>
                ) : inspection ? (
                  <>
                    <p className="history-record-line">
                      {inspection.productCount} 款 · 窗口观测{' '}
                      {inspection.observations.length} 条 ·{' '}
                      {inspection.windowKeys.length
                        ? inspection.windowKeys
                            .map((window) => WINDOW_LABELS[window])
                            .join('、')
                        : '无真实窗口'}
                    </p>
                    <p className="history-record-line">
                      业务日期{' '}
                      {inspection.businessDates.length
                        ? inspection.businessDates.join('、')
                        : '待核'} · 采集时点{' '}
                      {inspection.observations.some(
                        (item) => item.timePrecision === 'minute',
                      )
                        ? '精确到时分'
                        : inspection.observations.length
                          ? '仅日期（时分待核）'
                          : '未知'}
                    </p>
                    {inspection.evidence === 'synthetic' && (
                        <p className="history-record-warn">虚构/演示来源 · 跳过</p>
                    )}
                    {inspection.evidence !== 'synthetic' &&
                      inspection.observations.length === 0 && (
                        <p className="history-record-warn">无真实窗口 · 不可归档</p>
                      )}
                    {duplicates > 0 && (
                      <p className="history-record-line">
                        与另外 {duplicates} 个来源相同 · 指纹{' '}
                        {record.fingerprint.slice(0, 8)}
                      </p>
                    )}
                  </>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}

      <div className="history-scope">
        <h3>口径确认（可选）</h3>
        <p className="history-note">未填或未知 · 待核</p>
        <div className="history-field-grid">
          <label className="history-field">
            <span>来源</span>
            <Input
              value={source}
              onChange={(event) => setSource(event.target.value)}
            />
          </label>
          <label className="history-field">
            <span>类目</span>
            <Input
              value={category}
              onChange={(event) => setCategory(event.target.value)}
            />
          </label>
          <label className="history-field">
            <span>榜单范围</span>
            <Input
              value={boardScope}
              onChange={(event) => setBoardScope(event.target.value)}
            />
          </label>
          <label className="history-field">
            <span>统计定义</span>
            <Input
              value={definition}
              onChange={(event) => setDefinition(event.target.value)}
            />
          </label>
          <label className="history-field">
            <span>时区</span>
            <Input
              value={timeZone}
              onChange={(event) => setTimeZone(event.target.value)}
            />
          </label>
          <label className="history-field">
            <span>币种</span>
            <Input
              value={currency}
              onChange={(event) => setCurrency(event.target.value)}
            />
          </label>
          <div className="history-field">
            <span>业务日期</span>
            <Popover open={calendarOpen} onOpenChange={setCalendarOpen}>
              <PopoverTrigger asChild>
                <Button type="button" size="sm" className="history-secondary">
                  <CalendarDays aria-hidden="true" />
                  {businessDate || '选择日期'}
                </Button>
              </PopoverTrigger>
              <PopoverContent align="start">
                <Calendar
                  mode="single"
                  selected={openDate(businessDate)}
                  onSelect={handleCalendars}
                />
                {businessDate && (
                  <Button
                    type="button"
                    size="sm"
                    className="history-ghost"
                    onClick={() => {
                      setBusinessDate('');
                      setCalendarOpen(false);
                    }}
                  >
                    清空日期
                  </Button>
                )}
              </PopoverContent>
            </Popover>
          </div>
        </div>
        <label className="history-confirm">
          <Checkbox
            checked={confirmed}
            aria-label="已核对来源、榜单范围与统计定义"
            onCheckedChange={(value) => setConfirmed(value === true)}
          />
          <span>已核对来源、榜单范围与统计定义</span>
        </label>
      </div>

      <div className="history-actions">
        <Button
          type="button"
          size="sm"
          className="history-primary"
          onClick={() => {
            void runImport();
          }}
          disabled={busy || archive.isPending}
        >
          {busy ? '正在归档…' : `确认归档 ${archivable.length} 个来源`}
        </Button>
        <span className="history-note">同日多文件各自保留批次 · 末批待核</span>
      </div>

      {results.length > 0 && (
        <ul className="history-results" role="status">
          {results.map((line, index) => (
            <li key={`${index}-${line}`}>{line}</li>
          ))}
        </ul>
      )}

      {failures.length > 0 && (
        <ul className="history-results" data-tone="error" role="alert">
          {failures.map((line, index) => (
            <li key={`${index}-${line}`}>{line}</li>
          ))}
        </ul>
      )}
    </section>
  );
}
