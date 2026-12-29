import type { TreemapOutcome } from '@braceglass/workers';
import { useMemo } from 'preact/hooks';
import type { Translate } from '../i18nContext';
import {
  TREEMAP_HEIGHT,
  TREEMAP_WIDTH,
  cellLines,
  layoutItems,
  toTreemapItem,
  type TreemapItem,
} from '../treemap/model';

export type TreemapView = 'chart' | 'table';

export interface TreemapPanelProps {
  /** `undefined` while sizes are computed, `null` without a parsed document. */
  readonly outcome: TreemapOutcome | null | undefined;
  readonly depth: number;
  readonly view: TreemapView;
  /** Pointer of the selected value, when there is one. */
  readonly selection: string | null;
  readonly t: Translate;
  readonly formatNumber: (value: number) => string;
  readonly formatPercent: (value: number) => string;
  readonly formatBytes: (bytes: number) => string;
  readonly onShow: (pointer: string) => void;
  readonly onDepth: (depth: number) => void;
  readonly onView: (view: TreemapView) => void;
  readonly onReveal: (pointer: string) => void;
  readonly onExport: (format: 'svg' | 'png') => void;
}

export const TREEMAP_DEPTHS = [1, 2, 3, 4] as const;

/** Pointer of the parent of `pointer` (`""` stays at the root). */
export function parentPointer(pointer: string): string {
  const slash = pointer.lastIndexOf('/');
  return slash <= 0 ? '' : pointer.slice(0, slash);
}

/** Depth-first list of the items, for the table alternative. */
function flatten(root: TreemapItem): { item: TreemapItem; depth: number }[] {
  const rows: { item: TreemapItem; depth: number }[] = [];
  const stack = [{ item: root, depth: 0 }];
  while (stack.length > 0) {
    const current = stack.pop() as { item: TreemapItem; depth: number };
    rows.push(current);
    for (let k = current.item.children.length - 1; k >= 0; k -= 1) {
      const child = current.item.children[k];
      if (child) {
        stack.push({ item: child, depth: current.depth + 1 });
      }
    }
  }
  return rows;
}

/** Subtree sizes as a treemap with a table alternative (plan: "Treemap"). */
export function TreemapPanel({
  outcome,
  depth,
  view,
  selection,
  t,
  formatNumber,
  formatPercent,
  formatBytes,
  onShow,
  onDepth,
  onView,
  onReveal,
  onExport,
}: TreemapPanelProps) {
  const root = useMemo(
    () =>
      outcome?.ok
        ? toTreemapItem(outcome.root, {
            root: t('treemap.root'),
            others: (count) => t('treemap.others', { count: formatNumber(count) }),
          })
        : null,
    [outcome, t('treemap.root')],
  );
  const cells = useMemo(() => (root ? layoutItems(root) : []), [root]);

  if (outcome === null) {
    return <p class="panel-empty">{t('treemap.noDocument')}</p>;
  }
  const pick = (item: TreemapItem) => {
    if (item.pointer === null) {
      return;
    }
    onReveal(item.pointer);
    if (item.childCount > 0 && item.pointer !== root?.pointer) {
      onShow(item.pointer);
    }
  };
  const shownPointer = outcome?.ok ? outcome.root.pointer : null;
  let status: string;
  if (outcome === undefined) {
    status = t('treemap.running');
  } else if (!outcome.ok) {
    status = t(`treemap.error.${outcome.reason}`);
  } else {
    status = t('treemap.summary', {
      pointer: shownPointer === '' ? t('treemap.root') : (shownPointer ?? ''),
      size: formatBytes(outcome.root.bytes),
    });
  }
  const title = root
    ? t('treemap.chartTitle', { name: root.label, size: formatBytes(root.bytes) })
    : '';

  return (
    <div class="treemap">
      <div class="treemap-toolbar">
        <button
          type="button"
          disabled={shownPointer === null || shownPointer === ''}
          onClick={() => onShow(parentPointer(shownPointer ?? ''))}
        >
          {t('treemap.up')}
        </button>
        <button type="button" disabled={selection === null} onClick={() => onShow(selection ?? '')}>
          {t('treemap.useSelection')}
        </button>
        <label class="field">
          <span>{t('treemap.depth')}</span>
          <select
            value={String(depth)}
            onChange={(event) => onDepth(Number(event.currentTarget.value))}
          >
            {TREEMAP_DEPTHS.map((value) => (
              <option key={value} value={String(value)}>
                {formatNumber(value)}
              </option>
            ))}
          </select>
        </label>
        <fieldset class="segmented">
          <legend class="visually-hidden">{t('treemap.view')}</legend>
          {(['chart', 'table'] as const).map((value) => (
            <label key={value} class="field">
              <input
                type="radio"
                name="treemap-view"
                value={value}
                checked={view === value}
                onChange={() => onView(value)}
              />
              <span>{t(`treemap.view.${value}`)}</span>
            </label>
          ))}
        </fieldset>
        <button type="button" disabled={!root} onClick={() => onExport('svg')}>
          {t('treemap.saveSvg')}
        </button>
        <button type="button" disabled={!root} onClick={() => onExport('png')}>
          {t('treemap.savePng')}
        </button>
      </div>
      <p
        class={`treemap-status${outcome && !outcome.ok ? ' is-error' : ''}`}
        role="status"
        aria-live="polite"
      >
        {status}
      </p>
      {root && view === 'chart' ? (
        <>
          <svg
            class="treemap-chart"
            viewBox={`0 0 ${TREEMAP_WIDTH} ${TREEMAP_HEIGHT}`}
            role="img"
            aria-labelledby="treemap-title"
            data-testid="treemap-chart"
          >
            <title id="treemap-title">{title}</title>
            {cells.map((cell, position) => (
              <g
                key={position}
                class={`tm-cell tm-${cell.item.kind}${cell.item.pointer === null ? '' : ' is-interactive'}`}
                data-pointer={cell.item.pointer ?? undefined}
                onClick={() => pick(cell.item)}
              >
                <rect
                  x={cell.rect.x}
                  y={cell.rect.y}
                  width={cell.rect.width}
                  height={cell.rect.height}
                />
                {cellLines(cell, formatBytes(cell.item.bytes)).map((line, k) => (
                  <text key={k} x={line.x} y={line.y}>
                    {line.text}
                  </text>
                ))}
              </g>
            ))}
          </svg>
          <p class="treemap-line">{t('treemap.chartHint')}</p>
        </>
      ) : null}
      {root && view === 'table' ? (
        <table class="data-table treemap-table">
          <caption>{title}</caption>
          <thead>
            <tr>
              <th scope="col">{t('treemap.column.name')}</th>
              <th scope="col">{t('treemap.column.type')}</th>
              <th scope="col">{t('treemap.column.size')}</th>
              <th scope="col">{t('treemap.column.share')}</th>
            </tr>
          </thead>
          <tbody>
            {flatten(root).map(({ item, depth: level }, position) => (
              <tr key={position}>
                <th scope="row" class={`treemap-name level-${Math.min(level, 4)}`}>
                  {item.pointer === null ? (
                    item.label
                  ) : (
                    <button
                      type="button"
                      class="link-button"
                      aria-label={t(
                        item.childCount > 0 && level > 0 ? 'treemap.open' : 'treemap.reveal',
                        { name: item.label },
                      )}
                      onClick={() => pick(item)}
                    >
                      {item.label}
                    </button>
                  )}
                </th>
                <td>{t(`treemap.kind.${item.kind}`)}</td>
                <td class="numeric">{formatBytes(item.bytes)}</td>
                <td class="numeric">
                  {formatPercent(root.bytes > 0 ? item.bytes / root.bytes : 0)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
    </div>
  );
}
