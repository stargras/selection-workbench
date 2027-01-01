import {
  forwardRef,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type FocusEvent as ReactFocusEvent,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react';
import { ChevronDown } from 'lucide-react';

import { Button } from '@client/src/components/ui/button';

import {
  CATEGORY_CASCADE_FOLLOW_LABEL,
  CATEGORY_CASCADE_FOLLOW_ROW_ID,
  cascadeKeyIntent,
  type CategoryCascadeColumn as CascadeColumn,
} from './collector/category-cascade-model';
import type { RankCategoryDirectory } from './collector/rank-category-snapshot';
import type { RankCategoryOption } from './collector/shop-browser-categories';
import CategoryCascadeColumn from './CategoryCascadeColumn';
import './category-cascade.css';

export interface ShopBrowserCategoryPickerProps {
  /** 表单值：所选类目的原始 label；空串表示跟随官方窗口当前类目。 */
  value: string;
  onChange: (value: string) => void;
  directory: RankCategoryDirectory | null;
  disabled?: boolean;
  allowFollow?: boolean;
  officialCategory?: string;
  id?: string;
  'aria-describedby'?: string;
  'aria-invalid'?: boolean;
}

function rankColumn(path: string[], children: readonly RankCategoryOption[], allowFollow: boolean): CascadeColumn {
  const rows: CascadeColumn['rows'] = path.length || !allowFollow ? [] : [{
    rowId: CATEGORY_CASCADE_FOLLOW_ROW_ID, nodeId: '', name: CATEGORY_CASCADE_FOLLOW_LABEL,
    kind: 'follow', label: '', hasChildren: false, selectable: true,
  }];
  for (const { name, hasChildren } of children) {
    const childPath = [...path, name];
    const nodeId = JSON.stringify(childPath);
    rows.push({ rowId: nodeId, nodeId, name, kind: name === '全部' && !hasChildren ? 'all' : 'node',
      label: childPath.join(' / '), hasChildren, selectable: !hasChildren });
  }
  return { parentId: path.length ? JSON.stringify(path) : null, rows };
}

const ShopBrowserCategoryPicker = forwardRef<
  HTMLButtonElement,
  ShopBrowserCategoryPickerProps
>(function ShopBrowserCategoryPicker(
  {
    value,
    onChange,
    directory,
    disabled = false,
    allowFollow = true,
    officialCategory,
    id,
    'aria-describedby': ariaDescribedBy,
    'aria-invalid': ariaInvalid,
  },
  ref,
) {
  const baseId = useId().replace(/[^A-Za-z0-9_-]/gu, '') || 'category-cascade';
  const popupId = `${baseId}-popup`;

  const [open, setOpen] = useState(false);
  const [expandedPath, setExpandedPath] = useState<string[]>([]);
  const [activeColumn, setActiveColumn] = useState(0);
  const [activeRows, setActiveRows] = useState<number[]>([0]);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const columnRefs = useRef<Array<HTMLDivElement | null>>([]);

  const columns = useMemo(() => [[], ...expandedPath.map((_, index) => expandedPath.slice(0, index + 1))]
    .map((path) => rankColumn(path, directory?.columns.get(JSON.stringify(path)) ?? [], allowFollow)), [directory, expandedPath, allowFollow]);

  const columnOptionIds = useMemo(
    () =>
      columns.map(
        (_column, columnIndex) =>
          (rowIndex: number): string =>
            `${baseId}-c${columnIndex}-o${rowIndex}`,
      ),
    [columns, baseId],
  );

  const close = (restoreFocus: boolean): void => {
    setOpen(false);
    setExpandedPath([]);
    if (restoreFocus) triggerRef.current?.focus();
  };

  const setActiveRowAt = (columnIndex: number, rowIndex: number): void => {
    setActiveRows((previous: number[]) => {
      const next = previous.slice();
      next[columnIndex] = rowIndex;
      return next;
    });
  };

  const openPicker = (): void => {
    if (disabled) return;
    setExpandedPath([]);
    setActiveColumn(0);
    setActiveRows([0]);
    setOpen(true);
  };

  const expandAt = (columnIndex: number, rowIndex: number): void => {
    const row = columns[columnIndex]?.rows[rowIndex];
    if (!row || !row.hasChildren) return;
    const nextPath = [...expandedPath.slice(0, columnIndex), row.name];
    setExpandedPath(nextPath);
    setActiveColumn(columnIndex + 1);
    setActiveRowAt(columnIndex + 1, 0);
    setOpen(true);
  };

  const chooseAt = (columnIndex: number, rowIndex: number): void => {
    const row = columns[columnIndex]?.rows[rowIndex];
    if (!row || disabled) return;
    setActiveColumn(columnIndex);
    setActiveRowAt(columnIndex, rowIndex);
    if (row.kind === 'node' && row.hasChildren) {
      expandAt(columnIndex, rowIndex);
      return;
    }
    if (!row.selectable) return;
    onChange(row.kind === 'follow' ? '' : row.label);
    close(true);
  };

  const hoverAt = (columnIndex: number, rowIndex: number): void => {
    if (columnIndex !== activeColumn) return;
    setActiveRowAt(columnIndex, rowIndex);
  };

  // 打开 / 换列后把焦点放进当前列；键盘与 aria-activedescendant 都以此为准。
  useEffect(() => {
    if (!open) return;
    columnRefs.current[activeColumn]?.focus();
  }, [open, activeColumn]);

  // 类目重载后展开列可能变少：把活动列收回到最后一列，避免键盘卡住。
  useEffect(() => {
    if (activeColumn <= columns.length - 1) return;
    setActiveColumn(Math.max(0, columns.length - 1));
  }, [activeColumn, columns.length]);

  // 忙碌禁用：立刻收起弹层，但不把焦点抢到忙碌中的按钮上。
  useEffect(() => {
    if (!open || !disabled) return;
    setOpen(false);
    setExpandedPath([]);
  }, [open, disabled]);

  // 点击外部关闭（不含选择器自身容器）。
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent): void => {
      const container = containerRef.current;
      if (!container) return;
      if (event.target instanceof Node && container.contains(event.target)) return;
      setOpen(false);
      setExpandedPath([]);
    };
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, [open]);

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    if (!open) {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        openPicker();
      }
      return;
    }
    if (event.key === 'Tab') {
      // 不拦截 Tab：焦点照常离开选择器，只收起弹层。
      setOpen(false);
      setExpandedPath([]);
      return;
    }
    const intent = cascadeKeyIntent({
      key: event.key,
      column: activeColumn,
      rowIndex: activeRows[activeColumn] ?? 0,
      columns,
    });
    switch (intent.type) {
      case 'close':
        event.preventDefault();
        close(true);
        return;
      case 'move':
        event.preventDefault();
        setActiveColumn(intent.column);
        setActiveRowAt(intent.column, intent.rowIndex);
        return;
      case 'expand':
        event.preventDefault();
        expandAt(intent.column, intent.rowIndex);
        return;
      case 'commit':
        event.preventDefault();
        chooseAt(intent.column, intent.rowIndex);
        return;
      default:
        return;
    }
  };

  const onBlur = (event: ReactFocusEvent<HTMLDivElement>): void => {
    if (!open) return;
    const next = event.relatedTarget;
    if (next instanceof Node && event.currentTarget.contains(next)) return;
    setOpen(false);
    setExpandedPath([]);
  };

  const assignRef = (element: HTMLButtonElement | null): void => {
    triggerRef.current = element;
    if (typeof ref === 'function') ref(element);
    else if (ref) ref.current = element;
  };

  const emptyText = allowFollow ? CATEGORY_CASCADE_FOLLOW_LABEL : '选择行业类目';
  const followText = allowFollow && officialCategory !== undefined
    ? `跟随官方窗口 · ${officialCategory.trim() || '等待读取类目'}`
    : emptyText;
  const triggerText = value || followText;
  const pathText = expandedPath.length ? expandedPath.join(' / ') : triggerText;

  return (
    <div
      className="category-picker"
      ref={containerRef}
      onKeyDown={onKeyDown}
      onBlur={onBlur}
    >
      <Button
        ref={assignRef}
        type="button"
        variant="outline"
        id={id}
        className="category-picker-trigger rec-secondary"
        role="combobox"
        aria-label={allowFollow ? '行业类目' : '定时采集行业类目'}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? popupId : undefined}
        aria-describedby={ariaDescribedBy}
        aria-invalid={ariaInvalid ? true : undefined}
        disabled={disabled}
        onClick={() => {
          if (open) close(true);
          else openPicker();
        }}
      >
        <span className="category-picker-value" title={triggerText}>
          {triggerText}
        </span>
        <ChevronDown className="category-picker-caret" aria-hidden="true" />
      </Button>

      {open ? (
        <div className="category-picker-popup" id={popupId}>
          <p className="category-picker-path" title={pathText}>
            {pathText}
          </p>
          {!directory && <p role="status">{allowFollow ? '可直接跟随官方窗口；手动选择类目需先同步目录。' : '尚无本地快照，请先同步罗盘目录。'}</p>}
          {directory && columns.at(-1)?.rows.length === 0 && (
            <p role="status">当前目录无可选类目</p>
          )}
          <div className="category-picker-columns">
            {columns.map((column, columnIndex) => (
              <CategoryCascadeColumn
                key={`${columnIndex}:${column.parentId ?? 'root'}`}
                column={column}
                label={
                  columnIndex === 0
                    ? '一级行业'
                    : expandedPath[columnIndex - 1] || '行业类目'
                }
                active={columnIndex === activeColumn}
                activeRow={activeRows[columnIndex] ?? 0}
                selectedLabel={value}
                disabled={disabled}
                optionId={columnOptionIds[columnIndex]}
                listRef={(element) => {
                  columnRefs.current[columnIndex] = element;
                }}
                onHover={(rowIndex) => hoverAt(columnIndex, rowIndex)}
                onChoose={(rowIndex) => chooseAt(columnIndex, rowIndex)}
              />
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
});

export default ShopBrowserCategoryPicker;
