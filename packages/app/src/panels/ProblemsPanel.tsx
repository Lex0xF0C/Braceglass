import { DIAGNOSTIC_SEVERITY, type DiagnosticCode } from '@braceglass/core';
import type { LocatedDiagnostic } from '@braceglass/workers';
import type { Translate } from '../i18nContext';

export interface ProblemsPanelProps {
  readonly diagnostics: readonly LocatedDiagnostic[];
  readonly counts: Readonly<Partial<Record<DiagnosticCode, number>>>;
  readonly t: Translate;
  readonly formatNumber: (value: number) => string;
  readonly onPick: (diagnostic: LocatedDiagnostic) => void;
}

/** Diagnostics list: errors first, then warnings and notes, each jumping to its location. */
export function ProblemsPanel({
  diagnostics,
  counts,
  t,
  formatNumber,
  onPick,
}: ProblemsPanelProps) {
  const totals = { error: 0, warning: 0, info: 0 };
  for (const [code, count] of Object.entries(counts) as [DiagnosticCode, number][]) {
    totals[DIAGNOSTIC_SEVERITY[code]] += count;
  }
  const order = { error: 0, warning: 1, info: 2 } as const;
  const sorted = [...diagnostics].sort(
    (a, b) => order[a.severity] - order[b.severity] || a.range.start - b.range.start,
  );
  const truncated = Object.entries(counts).filter(
    ([code, count]) => (count ?? 0) > diagnostics.filter((d) => d.code === code).length,
  );
  if (diagnostics.length === 0) {
    return <p class="panel-empty">{t('problems.none')}</p>;
  }
  return (
    <div class="problems">
      <p class="problems-summary">
        {t('problems.summary', {
          errors: formatNumber(totals.error),
          warnings: formatNumber(totals.warning),
          notes: formatNumber(totals.info),
        })}
      </p>
      <ul class="problems-list">
        {sorted.map((diagnostic, position) => (
          <li key={`${diagnostic.code}-${diagnostic.range.start}-${position}`}>
            <button
              type="button"
              class={`problem severity-${diagnostic.severity}`}
              onClick={() => onPick(diagnostic)}
            >
              <span class="problem-severity">{t(`severity.${diagnostic.severity}`)}</span>
              <span class="problem-message">{t(diagnostic.messageKey, diagnostic.params)}</span>
              <span class="problem-where">
                {t('problems.location', {
                  line: formatNumber(diagnostic.line),
                  column: formatNumber(diagnostic.column),
                })}
                {diagnostic.pointer !== undefined ? (
                  <code>{diagnostic.pointer === '' ? '""' : diagnostic.pointer}</code>
                ) : null}
              </span>
            </button>
          </li>
        ))}
      </ul>
      {truncated.map(([code, count]) => (
        <p key={code} class="problems-truncated">
          {t('problems.truncated', {
            shown: formatNumber(diagnostics.filter((d) => d.code === code).length),
            total: formatNumber(count ?? 0),
            kind: t(`diagnostic.${code}.short`),
          })}
        </p>
      ))}
    </div>
  );
}
