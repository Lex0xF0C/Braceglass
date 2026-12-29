import { NodeKind } from '@braceglass/core';
import type { DiffOutcome, DiffSide, LocatedChange } from '@braceglass/workers';
import { useRef } from 'preact/hooks';
import type { Translate } from '../i18nContext';

export interface DiffPanelProps {
  /** Name of the document to compare with, or null before one is loaded. */
  readonly otherName: string | null;
  readonly arrayKey: string;
  /** `undefined` while comparing; `null` before the first comparison. */
  readonly outcome: DiffOutcome | null | undefined;
  readonly canCompare: boolean;
  readonly maxLength: string;
  readonly t: Translate;
  readonly tCount: (key: string, count: number) => string;
  readonly formatNumber: (value: number) => string;
  readonly onLoad: (file: File) => void;
  readonly onArrayKey: (key: string) => void;
  readonly onCompare: () => void;
  readonly onExport: () => void;
  readonly onPick: (change: LocatedChange) => void;
}

/** Structural comparison with another document and its JSON Patch (plan: "Structural diff"). */
export function DiffPanel({
  otherName,
  arrayKey,
  outcome,
  canCompare,
  maxLength,
  t,
  tCount,
  formatNumber,
  onLoad,
  onArrayKey,
  onCompare,
  onExport,
  onPick,
}: DiffPanelProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const notes: string[] = [];
  let status: string;
  if (!canCompare) {
    status = t('diff.noDocument');
  } else if (otherName === null) {
    status = t('diff.hint');
  } else if (outcome === undefined) {
    status = t('diff.running');
  } else if (outcome === null) {
    status = t('diff.ready', { name: otherName });
  } else if (outcome.ok) {
    status =
      outcome.total === 0
        ? t('diff.equal', { name: otherName })
        : `${tCount('diff.changes', outcome.total)} ${t('diff.counts', {
            added: formatNumber(outcome.counts.added),
            removed: formatNumber(outcome.counts.removed),
            changed: formatNumber(outcome.counts.changed),
            moved: formatNumber(outcome.counts.moved),
          })}${
            outcome.changes.length < outcome.total
              ? ` ${t('diff.truncated', {
                  shown: formatNumber(outcome.changes.length),
                  total: formatNumber(outcome.total),
                })}`
              : ''
          }`;
    if (arrayKey !== '') {
      notes.push(
        t('diff.keyedArrays', { count: formatNumber(outcome.keyedArrays), key: arrayKey }),
      );
      if (outcome.positionalFallbacks > 0) {
        notes.push(
          t('diff.fallbacks', {
            count: formatNumber(outcome.positionalFallbacks),
            key: arrayKey,
          }),
        );
      }
    }
  } else if (outcome.reason === 'right-syntax') {
    status = t('diff.error.right-syntax', {
      name: otherName,
      line: formatNumber(outcome.line),
      column: formatNumber(outcome.column),
      message: t(outcome.messageKey, outcome.params),
    });
  } else {
    status = t(`diff.error.${outcome.reason}`, { size: maxLength });
  }

  const describe = (side: DiffSide | null): string => {
    if (!side) {
      return '';
    }
    if (side.kind === NodeKind.Object) {
      return tCount('tree.object', side.childCount);
    }
    if (side.kind === NodeKind.Array) {
      return tCount('tree.array', side.childCount);
    }
    return side.preview;
  };
  const shownPath = (change: LocatedChange): string =>
    change.right?.pointer ?? change.left?.pointer ?? change.path;
  /** Line and column, with the side's own pointer when it differs from the one shown. */
  const where = (change: LocatedChange, side: DiffSide | null): string => {
    if (!side) {
      return '';
    }
    const location = t('problems.location', {
      line: formatNumber(side.line),
      column: formatNumber(side.column),
    });
    return side.pointer === shownPath(change)
      ? location
      : t('diff.where', { pointer: side.pointer === '' ? '""' : side.pointer, location });
  };
  const failed = outcome !== null && outcome !== undefined && !outcome.ok;

  return (
    <div class="diff">
      <form
        class="diff-toolbar"
        onSubmit={(event) => {
          event.preventDefault();
          if (canCompare && otherName !== null) {
            onCompare();
          }
        }}
      >
        <button type="button" onClick={() => inputRef.current?.click()}>
          {t('diff.load')}
        </button>
        <input
          ref={inputRef}
          type="file"
          accept=".json,.jsonc,.jsonl,.ndjson,.geojson,application/json,text/plain"
          class="visually-hidden"
          tabIndex={-1}
          aria-hidden="true"
          data-testid="diff-input"
          onChange={(event) => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = '';
            if (file) {
              onLoad(file);
            }
          }}
        />
        <label class="field">
          <span>{t('diff.arrayKey')}</span>
          <input
            type="text"
            class="diff-key"
            spellcheck={false}
            autocomplete="off"
            placeholder={t('diff.arrayKeyPlaceholder')}
            value={arrayKey}
            aria-describedby="diff-key-hint"
            onInput={(event) => onArrayKey(event.currentTarget.value)}
          />
        </label>
        <button type="submit" disabled={!canCompare || otherName === null || outcome === undefined}>
          {t('diff.compare')}
        </button>
        <button type="button" disabled={!outcome?.ok} onClick={onExport}>
          {t('diff.export')}
        </button>
      </form>
      <p id="diff-key-hint" class="diff-line">
        {t('diff.arrayKeyHint')}
      </p>
      <p class={`diff-status${failed ? ' is-error' : ''}`} role="status" aria-live="polite">
        {status}
      </p>
      {notes.map((note) => (
        <p key={note} class="diff-line">
          {note}
        </p>
      ))}
      {outcome?.ok && outcome.changes.length > 0 ? (
        <table class="data-table diff-table">
          <caption class="visually-hidden">
            {t('diff.tableCaption', { name: otherName ?? '' })}
          </caption>
          <thead>
            <tr>
              <th scope="col">{t('diff.column.change')}</th>
              <th scope="col">{t('diff.column.path')}</th>
              <th scope="col">{t('diff.column.before')}</th>
              <th scope="col">{t('diff.column.after')}</th>
            </tr>
          </thead>
          <tbody>
            {outcome.changes.map((change, position) => (
              <tr key={`${change.path}-${position}`} class={`diff-${change.kind}`}>
                <td>{t(`diff.kind.${change.kind}`)}</td>
                <td>
                  <button
                    type="button"
                    class="link-button diff-path"
                    title={t('diff.reveal')}
                    onClick={() => onPick(change)}
                  >
                    <code>{shownPath(change) === '' ? '""' : shownPath(change)}</code>
                  </button>
                </td>
                <td>
                  <span class="diff-value">{describe(change.left)}</span>
                  <span class="diff-where">{where(change, change.left)}</span>
                </td>
                <td>
                  <span class="diff-value">{describe(change.right)}</span>
                  <span class="diff-where">{where(change, change.right)}</span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
    </div>
  );
}
