import { SCHEMA_DRAFTS, type SchemaDraft } from '@braceglass/schema';
import type { LocatedIssue, SchemaFileInput, ValidationOutcome } from '@braceglass/workers';
import type { ComponentChildren } from 'preact';
import { useRef } from 'preact/hooks';
import type { Translate } from '../i18nContext';

export interface SchemaSettings {
  readonly main: number;
  readonly draft: SchemaDraft | 'auto';
  readonly assertFormat: boolean;
}

export type SchemaView = 'validate' | 'references' | 'definitions' | 'required';
export const SCHEMA_VIEWS: readonly SchemaView[] = [
  'validate',
  'references',
  'definitions',
  'required',
];

export interface SchemaPanelProps {
  readonly files: readonly SchemaFileInput[];
  readonly view: SchemaView;
  /** Content of the reading views (references, definitions, required properties). */
  readonly reading: ComponentChildren;
  readonly onView: (view: SchemaView) => void;
  readonly settings: SchemaSettings;
  /** `undefined` while validating; `null` before the first run. */
  readonly outcome: ValidationOutcome | null | undefined;
  readonly canValidate: boolean;
  readonly maxLength: string;
  readonly t: Translate;
  readonly tCount: (key: string, count: number) => string;
  readonly formatNumber: (value: number) => string;
  readonly onLoad: (files: readonly File[]) => void;
  readonly onClear: () => void;
  readonly onSettings: (settings: SchemaSettings) => void;
  readonly onValidate: () => void;
  readonly onPick: (issue: LocatedIssue) => void;
}

/** Keywords with a message of their own; others use `schema.keyword.other`. */
const KEYWORDS = new Set([
  'type',
  'required',
  'enum',
  'const',
  'format',
  'pattern',
  'minimum',
  'maximum',
  'exclusiveMinimum',
  'exclusiveMaximum',
  'multipleOf',
  'minLength',
  'maxLength',
  'minItems',
  'maxItems',
  'uniqueItems',
  'minProperties',
  'maxProperties',
  'additionalProperties',
  'additionalItems',
  'unevaluatedProperties',
  'unevaluatedItems',
  'propertyNames',
  'dependentRequired',
  'dependencies',
  'contains',
  'minContains',
  'maxContains',
  'not',
  'oneOf',
  'anyOf',
  'false',
]);

/** JSON Schema validation against files the user loads (plan: "JSON Schema validation"). */
export function SchemaPanel({
  files,
  view,
  reading,
  onView,
  settings,
  outcome,
  canValidate,
  maxLength,
  t,
  tCount,
  formatNumber,
  onLoad,
  onClear,
  onSettings,
  onValidate,
  onPick,
}: SchemaPanelProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const mainName = files[settings.main]?.name ?? '';

  let status: string;
  const notes: string[] = [];
  if (files.length === 0) {
    status = t('schema.none');
  } else if (!canValidate) {
    status = t('schema.noDocument');
  } else if (outcome === undefined) {
    status = t('schema.running');
  } else if (outcome === null) {
    status = t('schema.ready', { name: mainName });
  } else if (outcome.ok) {
    status = outcome.valid
      ? t('schema.valid', { name: mainName })
      : `${tCount('schema.invalid', outcome.total)}${
          outcome.issues.length < outcome.total
            ? ` ${t('schema.truncated', {
                shown: formatNumber(outcome.issues.length),
                total: formatNumber(outcome.total),
              })}`
            : ''
        }`;
    notes.push(
      t(`schema.draftUsed.${outcome.draftSource}`, {
        draft: t(`schema.draft.${outcome.draft}`),
        declared: outcome.declared ?? '',
      }),
    );
    if (!settings.assertFormat) {
      notes.push(t('schema.formatOff'));
    } else if (outcome.uncheckedFormats.length > 0) {
      notes.push(t('schema.uncheckedFormats', { list: outcome.uncheckedFormats.join(', ') }));
    }
    if (outcome.unknownKeywords.length > 0) {
      notes.push(t('schema.unknownKeywords', { list: outcome.unknownKeywords.join(', ') }));
    }
    if (outcome.records !== null) {
      notes.push(tCount('schema.records', outcome.records));
    }
    if (outcome.summaries > 0) {
      notes.push(tCount('schema.summaries', outcome.summaries));
    }
  } else if (outcome.reason === 'schema-syntax') {
    status = t('schema.error.schema-syntax', {
      file: outcome.file,
      line: formatNumber(outcome.line),
      column: formatNumber(outcome.column),
      message: t(outcome.messageKey, outcome.params),
    });
  } else if (outcome.reason === 'too-large') {
    status = t('schema.error.too-large', { size: maxLength });
  } else if (outcome.reason === 'no-document') {
    status = t('schema.noDocument');
  } else {
    status = t(`schema.error.${outcome.reason}`, {
      detail: 'detail' in outcome ? outcome.detail : '',
    });
  }

  const failed = outcome !== null && outcome !== undefined && (!outcome.ok || !outcome.valid);

  const validation = (
    <>
      <p class={`schema-status${failed ? ' is-error' : ''}`} role="status" aria-live="polite">
        {status}
      </p>
      {notes.map((note) => (
        <p key={note} class="schema-line">
          {note}
        </p>
      ))}
      {outcome?.ok && outcome.issues.length > 0 ? (
        <ul class="schema-issues" aria-label={t('schema.issuesLabel')}>
          {outcome.issues.map((issue, position) => (
            <li key={`${issue.pointer}-${issue.keywordLocation}-${position}`}>
              <button type="button" class="schema-issue" onClick={() => onPick(issue)}>
                <code class="schema-issue-pointer">
                  {issue.pointer === '' ? '""' : issue.pointer}
                </code>
                <span class="schema-issue-message">
                  {t(`schema.keyword.${KEYWORDS.has(issue.keyword) ? issue.keyword : 'other'}`, {
                    keyword: issue.keyword,
                  })}
                  <span class="schema-issue-detail" lang="en">
                    {issue.detail}
                  </span>
                </span>
                <span class="schema-issue-where">
                  {issue.line !== null && issue.column !== null
                    ? t('problems.location', {
                        line: formatNumber(issue.line),
                        column: formatNumber(issue.column),
                      })
                    : t('schema.noLocation')}
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </>
  );

  return (
    <div class="schema">
      <div class="schema-toolbar">
        <button type="button" onClick={() => inputRef.current?.click()}>
          {t('schema.load')}
        </button>
        <input
          ref={inputRef}
          type="file"
          multiple
          accept=".json,.schema.json,application/json,application/schema+json"
          class="visually-hidden"
          tabIndex={-1}
          aria-hidden="true"
          data-testid="schema-input"
          onChange={(event) => {
            const picked = Array.from(event.currentTarget.files ?? []);
            event.currentTarget.value = '';
            if (picked.length > 0) {
              onLoad(picked);
            }
          }}
        />
        {files.length > 1 ? (
          <label class="field">
            <span>{t('schema.main')}</span>
            <select
              value={String(settings.main)}
              onChange={(event) =>
                onSettings({ ...settings, main: Number(event.currentTarget.value) })
              }
            >
              {files.map((file, index) => (
                <option key={file.name} value={String(index)}>
                  {file.name}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        <label class="field">
          <span>{t('schema.draft')}</span>
          <select
            value={settings.draft}
            onChange={(event) =>
              onSettings({
                ...settings,
                draft: event.currentTarget.value as SchemaDraft | 'auto',
              })
            }
          >
            <option value="auto">{t('schema.draft.auto')}</option>
            {SCHEMA_DRAFTS.map((draft) => (
              <option key={draft} value={draft}>
                {t(`schema.draft.${draft}`)}
              </option>
            ))}
          </select>
        </label>
        <label class="field">
          <input
            type="checkbox"
            checked={settings.assertFormat}
            onChange={(event) =>
              onSettings({ ...settings, assertFormat: event.currentTarget.checked })
            }
          />
          <span>{t('schema.assertFormat')}</span>
        </label>
        <button
          type="button"
          disabled={!canValidate || files.length === 0 || outcome === undefined}
          onClick={onValidate}
        >
          {t('schema.validate')}
        </button>
        <button type="button" disabled={files.length === 0} onClick={onClear}>
          {t('schema.clear')}
        </button>
      </div>
      {files.length > 0 ? (
        <p class="schema-line">
          {t('schema.loaded', { names: files.map((file) => file.name).join(', ') })}
        </p>
      ) : null}
      <fieldset class="segmented schema-views">
        <legend class="visually-hidden">{t('schema.view')}</legend>
        {SCHEMA_VIEWS.map((value) => (
          <label key={value} class="field">
            <input
              type="radio"
              name="schema-view"
              value={value}
              checked={view === value}
              onChange={() => onView(value)}
            />
            <span>{t(`schema.view.${value}`)}</span>
          </label>
        ))}
      </fieldset>
      {view === 'validate' ? validation : reading}
    </div>
  );
}
