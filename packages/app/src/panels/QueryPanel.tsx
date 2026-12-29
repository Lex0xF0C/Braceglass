import { NodeKind } from '@braceglass/core';
import type { QueryHit, QueryOutcome } from '@braceglass/workers';
import type { Translate } from '../i18nContext';

export interface QueryPanelProps {
  readonly text: string;
  /** `undefined` while a query runs; `null` before the first run or after the document changed. */
  readonly outcome: QueryOutcome | null | undefined;
  readonly canRun: boolean;
  readonly t: Translate;
  readonly tCount: (key: string, count: number) => string;
  readonly formatNumber: (value: number) => string;
  readonly onText: (text: string) => void;
  readonly onRun: (text: string) => void;
  readonly onClear: () => void;
  readonly onPick: (hit: QueryHit) => void;
}

/** JSONPath (RFC 9535) query box and its results, each jumping to its node. */
export function QueryPanel({
  text,
  outcome,
  canRun,
  t,
  tCount,
  formatNumber,
  onText,
  onRun,
  onClear,
  onPick,
}: QueryPanelProps) {
  let status: string;
  if (!canRun) {
    status = t('query.noDocument');
  } else if (outcome === undefined) {
    status = t('query.running');
  } else if (outcome === null) {
    status = t('query.hint');
  } else if (outcome.ok) {
    status =
      outcome.total === 0
        ? t('query.none')
        : `${tCount('query.results', outcome.total)}${
            outcome.hits.length < outcome.total
              ? ` ${t('query.truncated', {
                  shown: formatNumber(outcome.hits.length),
                  total: formatNumber(outcome.total),
                })}`
              : ''
          }`;
  } else if (outcome.reason === 'invalid') {
    status = t(`query.error.${outcome.code}`, { position: formatNumber(outcome.position + 1) });
  } else {
    status = t(`query.${outcome.reason}`);
  }

  const valueOf = (hit: QueryHit): string => {
    if (hit.kind === NodeKind.Object) {
      return tCount('tree.object', hit.childCount);
    }
    if (hit.kind === NodeKind.Array) {
      return tCount('tree.array', hit.childCount);
    }
    return hit.preview;
  };

  return (
    <div class="query">
      <form
        class="query-form"
        onSubmit={(event) => {
          event.preventDefault();
          if (canRun && text.trim() !== '') {
            onRun(text);
          }
        }}
      >
        <label for="query-input">{t('query.label')}</label>
        <input
          id="query-input"
          type="text"
          spellcheck={false}
          autocomplete="off"
          value={text}
          aria-describedby="query-status"
          onInput={(event) => onText(event.currentTarget.value)}
        />
        <button type="submit" disabled={!canRun || text.trim() === ''}>
          {t('query.run')}
        </button>
        <button type="button" disabled={outcome === null} onClick={onClear}>
          {t('query.clear')}
        </button>
      </form>
      <p
        id="query-status"
        class={`query-status${outcome && !outcome.ok ? ' is-error' : ''}`}
        role="status"
        aria-live="polite"
      >
        {status}
      </p>
      {outcome?.ok && outcome.hits.length > 0 ? (
        <ol class="query-results" aria-label={t('query.resultsLabel')}>
          {outcome.hits.map((hit, position) => (
            <li key={`${hit.id}-${position}`}>
              <button type="button" class="query-hit" onClick={() => onPick(hit)}>
                <code class="query-hit-path">{hit.jsonPath}</code>
                <span class="query-hit-value">{valueOf(hit)}</span>
                <span class="query-hit-where">
                  {t('problems.location', {
                    line: formatNumber(hit.line),
                    column: formatNumber(hit.column),
                  })}
                </span>
              </button>
            </li>
          ))}
        </ol>
      ) : null}
    </div>
  );
}
