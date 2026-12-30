import type { MessageParams, ProjectDocument } from '@braceglass/core';
import { useRef } from 'preact/hooks';
import type { Translate } from '../i18nContext';
import type { SavedProjectInfo } from '../project/store';

export interface ProjectStatus {
  readonly kind: 'info' | 'error';
  readonly key: string;
  readonly params?: MessageParams;
}

export interface ProjectPanelProps {
  readonly name: string;
  readonly documents: readonly ProjectDocument[];
  readonly active: string | null;
  /** Names of the loaded schema files (the Schema tab), which belong to the project. */
  readonly schemaNames: readonly string[];
  /** The open document can be added (it has a name and its text is in the editor). */
  readonly canAdd: boolean;
  /** Saved projects; null while loading or when the browser has no storage. */
  readonly saved: readonly SavedProjectInfo[] | null;
  readonly status: ProjectStatus | null;
  readonly busy: boolean;
  readonly t: Translate;
  readonly formatNumber: (value: number) => string;
  readonly formatSize: (length: number) => string;
  readonly formatDate: (time: number) => string;
  readonly onName: (name: string) => void;
  readonly onAddCurrent: () => void;
  readonly onAddFiles: (files: readonly File[]) => void;
  readonly onOpen: (name: string) => void;
  readonly onRemove: (name: string) => void;
  readonly onSchema: (document: string, schema: string | null) => void;
  readonly onNew: () => void;
  readonly onExport: () => void;
  readonly onImport: (file: File) => void;
  readonly onSave: () => void;
  readonly onOpenSaved: (name: string) => void;
  readonly onDeleteSaved: (name: string) => void;
}

/** Several documents with their schemas, saved in the browser or as ZIP (plan: M4 "Projects"). */
export function ProjectPanel({
  name,
  documents,
  active,
  schemaNames,
  canAdd,
  saved,
  status,
  busy,
  t,
  formatNumber,
  formatSize,
  formatDate,
  onName,
  onAddCurrent,
  onAddFiles,
  onOpen,
  onRemove,
  onSchema,
  onNew,
  onExport,
  onImport,
  onSave,
  onOpenSaved,
  onDeleteSaved,
}: ProjectPanelProps) {
  const filesRef = useRef<HTMLInputElement>(null);
  const zipRef = useRef<HTMLInputElement>(null);
  const empty = documents.length === 0 && schemaNames.length === 0;

  return (
    <div class="project">
      <div class="project-toolbar">
        <label class="field">
          <span>{t('project.name')}</span>
          <input
            type="text"
            class="project-name"
            value={name}
            placeholder={t('project.untitled')}
            autocomplete="off"
            onInput={(event) => onName(event.currentTarget.value)}
          />
        </label>
        <button type="button" disabled={!canAdd || busy} onClick={onAddCurrent}>
          {t('project.addCurrent')}
        </button>
        <button type="button" disabled={busy} onClick={() => filesRef.current?.click()}>
          {t('project.addFiles')}
        </button>
        <input
          ref={filesRef}
          type="file"
          multiple
          accept=".json,.jsonc,.jsonl,.ndjson,.geojson,application/json,text/plain"
          class="visually-hidden"
          tabIndex={-1}
          aria-hidden="true"
          data-testid="project-files-input"
          onChange={(event) => {
            const picked = Array.from(event.currentTarget.files ?? []);
            event.currentTarget.value = '';
            if (picked.length > 0) {
              onAddFiles(picked);
            }
          }}
        />
        <span class="toolbar-separator" aria-hidden="true" />
        <button type="button" disabled={empty || busy} onClick={onSave}>
          {t('project.save')}
        </button>
        <button type="button" disabled={empty || busy} onClick={onExport}>
          {t('project.export')}
        </button>
        <button type="button" disabled={busy} onClick={() => zipRef.current?.click()}>
          {t('project.import')}
        </button>
        <input
          ref={zipRef}
          type="file"
          accept=".zip,application/zip"
          class="visually-hidden"
          tabIndex={-1}
          aria-hidden="true"
          data-testid="project-zip-input"
          onChange={(event) => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = '';
            if (file) {
              onImport(file);
            }
          }}
        />
        <button type="button" disabled={empty || busy} onClick={onNew}>
          {t('project.new')}
        </button>
      </div>
      <p
        class={`project-status${status?.kind === 'error' ? ' is-error' : ''}`}
        role="status"
        aria-live="polite"
      >
        {status ? t(status.key, status.params) : documents.length === 0 ? t('project.hint') : ''}
      </p>
      {documents.length > 0 ? (
        <table class="data-table project-table">
          <caption>
            {t('project.documentsCaption', { count: formatNumber(documents.length) })}
          </caption>
          <thead>
            <tr>
              <th scope="col">{t('project.column.document')}</th>
              <th scope="col">{t('project.column.size')}</th>
              <th scope="col">{t('project.column.schema')}</th>
              <th scope="col">{t('project.column.actions')}</th>
            </tr>
          </thead>
          <tbody>
            {documents.map((document) => (
              <tr key={document.name} aria-current={document.name === active ? 'true' : undefined}>
                <td>
                  <button
                    type="button"
                    class="link-button"
                    disabled={busy}
                    onClick={() => onOpen(document.name)}
                  >
                    {document.name}
                  </button>
                  {document.name === active ? (
                    <span class="project-open">{t('project.open')}</span>
                  ) : null}
                </td>
                <td class="numeric">{formatSize(document.text.length)}</td>
                <td>
                  <select
                    aria-label={t('project.schemaFor', { name: document.name })}
                    value={document.schema ?? ''}
                    onChange={(event) =>
                      onSchema(
                        document.name,
                        event.currentTarget.value === '' ? null : event.currentTarget.value,
                      )
                    }
                  >
                    <option value="">{t('project.noSchema')}</option>
                    {schemaNames.map((schema) => (
                      <option key={schema} value={schema}>
                        {schema}
                      </option>
                    ))}
                    {document.schema !== null && !schemaNames.includes(document.schema) ? (
                      <option value={document.schema}>
                        {t('project.missingSchema', { name: document.schema })}
                      </option>
                    ) : null}
                  </select>
                </td>
                <td>
                  <button
                    type="button"
                    aria-label={t('project.removeNamed', { name: document.name })}
                    disabled={busy}
                    onClick={() => onRemove(document.name)}
                  >
                    {t('project.remove')}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
      {schemaNames.length > 0 ? (
        <p class="project-line">
          {t('project.schemas', { names: schemaNames.join(t('convert.listSeparator')) })}
        </p>
      ) : null}
      {saved && saved.length > 0 ? (
        <table class="data-table project-table">
          <caption>{t('project.savedCaption')}</caption>
          <thead>
            <tr>
              <th scope="col">{t('project.column.project')}</th>
              <th scope="col">{t('project.column.saved')}</th>
              <th scope="col">{t('project.column.contents')}</th>
              <th scope="col">{t('project.column.actions')}</th>
            </tr>
          </thead>
          <tbody>
            {saved.map((entry) => (
              <tr key={entry.name}>
                <td>{entry.name}</td>
                <td>{formatDate(entry.savedAt)}</td>
                <td>
                  {t('project.contents', {
                    documents: formatNumber(entry.documents),
                    schemas: formatNumber(entry.schemas),
                  })}
                </td>
                <td class="project-actions">
                  <button
                    type="button"
                    aria-label={t('project.openSavedNamed', { name: entry.name })}
                    disabled={busy}
                    onClick={() => onOpenSaved(entry.name)}
                  >
                    {t('project.openSaved')}
                  </button>
                  <button
                    type="button"
                    aria-label={t('project.deleteSavedNamed', { name: entry.name })}
                    disabled={busy}
                    onClick={() => onDeleteSaved(entry.name)}
                  >
                    {t('project.deleteSaved')}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
      <p class="project-line">{t('project.privacy')}</p>
    </div>
  );
}
