import { useEffect, useRef, useState } from 'react';
import { ChevronRight } from 'lucide-react';

import {
  CATEGORY_CASCADE_ROW_HEIGHT,
  CATEGORY_CASCADE_VIEWPORT_HEIGHT,
  cascadeScrollTopForRow,
  cascadeVirtualWindow,
  type CategoryCascadeColumn as CategoryCascadeColumnModel,
  type CategoryCascadeRow,
} from './collector/category-cascade-model';

export interface CategoryCascadeColumnProps {
  column: CategoryCascadeColumnModel;
  /** 该列的无障碍名称，例如「一级行业」或该级父类目名。 */
  label: string;
  active: boolean;
  activeRow: number;
  /** 表单当前值（原始 label），用于高亮已选项。 */
  selectedLabel: string;
  disabled: boolean;
  optionId: (rowIndex: number) => string;
  listRef: (element: HTMLDivElement | null) => void;
  onHover: (rowIndex: number) => void;
  onChoose: (rowIndex: number) => void;
}

const isSelectedRow = (
  row: CategoryCascadeRow,
  selectedLabel: string,
): boolean => {
  if (row.kind === 'follow') return selectedLabel === '';
  return Boolean(row.label) && row.label === selectedLabel;
};

// 一列类目：固定行高 + 绝对行位置 + spacer，只渲染可见行附近（虚拟化）。
const CategoryCascadeColumn = ({
  column,
  label,
  active,
  activeRow,
  selectedLabel,
  disabled,
  optionId,
  listRef,
  onHover,
  onChoose,
}: CategoryCascadeColumnProps) => {
  const [scrollTop, setScrollTop] = useState(0);
  const elementRef = useRef<HTMLDivElement | null>(null);

  const rowCount = column.rows.length;
  const safeActiveRow = Math.min(Math.max(activeRow, 0), Math.max(rowCount - 1, 0));
  const virtualWindow = cascadeVirtualWindow({ rowCount, scrollTop });

  // 活动行必须可见：只在需要时最小幅度滚动。
  useEffect(() => {
    const element = elementRef.current;
    if (!element || !active) return;
    const next = cascadeScrollTopForRow({
      rowIndex: safeActiveRow,
      scrollTop: element.scrollTop,
    });
    if (next !== element.scrollTop) element.scrollTop = next;
  }, [active, safeActiveRow]);

  const setElement = (element: HTMLDivElement | null): void => {
    elementRef.current = element;
    listRef(element);
  };

  const visibleRows = column.rows.slice(virtualWindow.start, virtualWindow.end);

  return (
    <div
      ref={setElement}
      className="category-cascade-column"
      style={{ height: CATEGORY_CASCADE_VIEWPORT_HEIGHT }}
      data-active={active ? 'true' : 'false'}
      role="listbox"
      aria-label={label}
      aria-activedescendant={
        active &&
        safeActiveRow >= virtualWindow.start &&
        safeActiveRow < virtualWindow.end
          ? optionId(safeActiveRow)
          : undefined
      }
      tabIndex={active ? 0 : -1}
      onScroll={(event) => setScrollTop(event.currentTarget.scrollTop)}
    >
      <div
        className="category-cascade-spacer"
        aria-hidden="true"
        style={{ height: virtualWindow.totalHeight }}
      />
      {visibleRows.map((row: CategoryCascadeRow, offset: number) => {
        const index = virtualWindow.start + offset;
        const selected = isSelectedRow(row, selectedLabel);
        const blocked = disabled || (!row.selectable && !row.hasChildren);
        return (
          <div
            key={row.rowId}
            id={optionId(index)}
            role="option"
            aria-selected={selected}
            aria-disabled={blocked ? true : undefined}
            className="category-cascade-row"
            data-active={active && index === safeActiveRow ? 'true' : 'false'}
            data-selected={selected ? 'true' : 'false'}
            data-blocked={blocked ? 'true' : 'false'}
            data-branch={row.hasChildren ? 'true' : 'false'}
            style={{
              top: index * CATEGORY_CASCADE_ROW_HEIGHT,
              height: CATEGORY_CASCADE_ROW_HEIGHT,
            }}
            // 保持焦点在列上，鼠标点击不会把焦点丢给行元素。
            onMouseDown={(event) => event.preventDefault()}
            onMouseEnter={() => onHover(index)}
            onClick={() => onChoose(index)}
          >
            <span className="category-cascade-name" title={row.name}>{row.name}</span>
            {row.hasChildren ? (
              <ChevronRight
                className="category-cascade-arrow"
                aria-hidden="true"
              />
            ) : null}
          </div>
        );
      })}
    </div>
  );
};

export default CategoryCascadeColumn;
