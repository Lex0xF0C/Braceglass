import { NodeKind, type TableCandidate } from '@braceglass/core';
import type { TableCellView, TableOutcome } from '@braceglass/workers';
import type { Translate } from '../i18nContext';

export interface CsvSettings {
  readonly protectFormulas: boolean;
  readonly byteOrderMark: boolean;
}

export interface TablePanelProps {
  /** `undefined` while the candidates are being found, `null` without a parsed document. */
  readonly candidates: readonly TableCandidate[] | null | undefined;
  /** `undefined` while a page loads, `null` before an array is chosen. */
  readonly outcome: TableOutcome | null | undefined;
  readonly pageSize: number;
  readonly csv: CsvSettings;
  /** Pointer of the selected value, when there is one. */
  readonly selection: string | null;
  readonly t: Translate;
  readonly tCount: (key: string, count: number) => string;
  readonly formatNumber: (value: number) => string;
  readonly onShow: (pointer: string, offset: number) => void;
  readonly onCsv: (settings: CsvSettings) => void;
  readonly onExport: () => void;
  readonly onPick: (pointer: string) => void;
}

/** Arrays of objects as a table, with CSV export (plan: "Table view"). */
export function TablePanel({
  candidates,
  outcome,
  pageSize,
  csv,
  selection,
  t,
  tCount,
  formatNumber,
  onShow,
  onCsv,
  onExport,
  onPick,
}: TablePanelProps) {
  if (candidates === undefined) {
    return <p class="panel-empty">{t('table.loading')}</p>;
  }
  if (candidates === null) {
    return <p class="panel-empty">{t('table.noDocument')}</p>;
  }
  const shown = outcome?.ok ? outcome : null;
  const cell = (view: TableCellView | null) => {
    if (!view) {
      return '';
    }
    if (view.kind === NodeKind.Object) {
      return tCount('tree.object', view.childCount);
    }
    if (view.kind === NodeKind.Array) {
      return tCount('tree.array', view.childCount);
    }
    return view.text;
  };
  const cellClass = (view: TableCellView | null) => {
    switch (view?.kind) {
      case NodeKind.String:
        return 'value-string';
      case NodeKind.Number:
        return 'numeric value-number';
      case NodeKind.Object:
      case NodeKind.Array:
        return 'value-container';
      case undefined:
        return '';
      default:
        return 'value-literal';
    }
  };
  const listed = candidates.some((candidate) => candidate.pointer === shown?.pointer);

  let status: string;
  if (outcome === undefined) {
    status = t('table.running');
  } else if (outcome === null) {
    status = candidates.length === 0 ? t('table.none') : t('table.hint');
  } else if (!outcome.ok) {
    status = t(`table.error.${outcome.reason}`);
  } else if (outcome.items === 0) {
    status = t('table.empty');
  } else {
    status = t('table.rows', {
      from: formatNumber(outcome.offset + 1),
      to: formatNumber(outcome.offset + outcome.rows.length),
      total: formatNumber(outcome.items),
    });
  }

  return (
    <div class="table-view">
      <div class="table-toolbar">
        {candidates.length > 0 ? (
          <label class="field">
            <span>{t('table.array')}</span>
            <select
              value={listed ? shown?.pointer : ''}
              onChange={(event) => onShow(event.currentTarget.value, 0)}
            >
              {listed ? null : <option value="">{shown ? shown.pointer : '—'}</option>}
              {candidates.map((candidate) => (
                <option key={candidate.pointer} value={candidate.pointer}>
                  {t(candidate.items === 1 ? 'table.option.one' : 'table.option', {
                    pointer: candidate.pointer === '' ? '""' : candidate.pointer,
                    items: formatNumber(candidate.items),
                  })}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        <button
          type="button"
          disabled={selection === null}
          onClick={() => onShow(selection ?? '', 0)}
        >
          {t('table.useSelection')}
        </button>
        <label class="field">
          <input
            type="checkbox"
            checked={csv.protectFormulas}
            onChange={(event) => onCsv({ ...csv, protectFormulas: event.currentTarget.checked })}
          />
          <span>{t('table.protectFormulas')}</span>
        </label>
        <label class="field">
          <input
            type="checkbox"
            checked={csv.byteOrderMark}
            onChange={(event) => onCsv({ ...csv, byteOrderMark: event.currentTarget.checked })}
          />
          <span>{t('table.byteOrderMark')}</span>
        </label>
        <button type="button" disabled={!shown} onClick={onExport}>
          {t('table.export')}
        </button>
      </div>
      <div class="table-pager">
        <p
          class={`table-status${outcome && !outcome.ok ? ' is-error' : ''}`}
          role="status"
          aria-live="polite"
        >
          {status}
        </p>
        {shown && shown.items > pageSize ? (
          <>
            <button
              type="button"
              disabled={shown.offset === 0}
              onClick={() => onShow(shown.pointer, Math.max(0, shown.offset - pageSize))}
            >
              {t('table.previous')}
            </button>
            <button
              type="button"
              disabled={shown.offset + shown.rows.length >= shown.items}
              onClick={() => onShow(shown.pointer, shown.offset + pageSize)}
            >
              {t('table.next')}
            </button>
          </>
        ) : null}
      </div>
      {shown && shown.otherColumns > 0 ? (
        <p class="table-line">
          {t('table.otherColumns', { count: formatNumber(shown.otherColumns) })}
        </p>
      ) : null}
      {shown && shown.rows.length > 0 ? (
        <table class="data-table table-grid">
          <caption>
            {t('table.caption', {
              pointer: shown.pointer === '' ? '""' : shown.pointer,
              items: formatNumber(shown.items),
            })}
          </caption>
          <thead>
            <tr>
              <th scope="col">{t('table.index')}</th>
              {shown.columns.map((column) => (
                <th key={column.key} scope="col">
                  <code>{column.key === '' ? '""' : column.key}</code>
                </th>
              ))}
              {shown.valueColumn ? <th scope="col">{t('table.valueColumn')}</th> : null}
            </tr>
          </thead>
          <tbody>
            {shown.rows.map((row) => (
              <tr key={row.index}>
                <th scope="row" class="numeric">
                  <button
                    type="button"
                    class="link-button"
                    aria-label={t('table.reveal', { index: formatNumber(row.index) })}
                    onClick={() => onPick(row.pointer)}
                  >
                    {formatNumber(row.index)}
                  </button>
                </th>
                {row.cells.map((view, position) => (
                  <td key={position} class={cellClass(view)}>
                    {cell(view)}
                  </td>
                ))}
                {shown.valueColumn ? <td class={cellClass(row.value)}>{cell(row.value)}</td> : null}
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
    </div>
  );
}
