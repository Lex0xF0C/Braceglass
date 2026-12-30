import type { MessageParams, XmlLosses, XmlMapping } from '@braceglass/core';
import { useRef } from 'preact/hooks';
import type { Translate } from '../i18nContext';

export type ConvertStatus =
  | { readonly kind: 'busy' }
  | {
      readonly kind: 'saved';
      readonly name: string;
      readonly escaped: number;
      readonly records: boolean;
      readonly comments: boolean;
    }
  | {
      readonly kind: 'converted';
      readonly source: string;
      readonly target: string;
      readonly encoding: string;
      readonly losses: XmlLosses;
    }
  | { readonly kind: 'error'; readonly key: string; readonly params?: MessageParams };

export interface ConvertSettings {
  readonly mapping: XmlMapping;
  readonly dropWhitespace: boolean;
}

export interface ConvertPanelProps {
  readonly canExport: boolean;
  readonly settings: ConvertSettings;
  readonly xmlText: string;
  readonly status: ConvertStatus | null;
  readonly t: Translate;
  readonly formatNumber: (value: number) => string;
  readonly onExport: () => void;
  readonly onSettings: (settings: ConvertSettings) => void;
  readonly onXmlText: (text: string) => void;
  readonly onConvertText: () => void;
  readonly onConvertFile: (file: File) => void;
}

/** XML ↔ JSON conversion (plan: M4 "XML ↔ JSON conversion", AGENTS.md §8). */
export function ConvertPanel({
  canExport,
  settings,
  xmlText,
  status,
  t,
  formatNumber,
  onExport,
  onSettings,
  onXmlText,
  onConvertText,
  onConvertFile,
}: ConvertPanelProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const busy = status?.kind === 'busy';

  const lines: string[] = [];
  if (status?.kind === 'saved') {
    lines.push(t('convert.saved', { name: status.name }));
    if (status.escaped > 0) {
      lines.push(t('convert.escaped', { count: formatNumber(status.escaped) }));
    }
    if (status.records) {
      lines.push(t('convert.records'));
    }
    if (status.comments) {
      lines.push(t('convert.commentsDropped'));
    }
  } else if (status?.kind === 'converted') {
    lines.push(
      t('convert.converted', {
        source: status.source,
        target: status.target,
        encoding: status.encoding,
      }),
    );
    const lost: string[] = [];
    if (status.losses.comments > 0) {
      lost.push(t('convert.lost.comments', { count: formatNumber(status.losses.comments) }));
    }
    if (status.losses.processingInstructions > 0) {
      lost.push(
        t('convert.lost.instructions', {
          count: formatNumber(status.losses.processingInstructions),
        }),
      );
    }
    if (status.losses.doctype) {
      lost.push(t('convert.lost.doctype'));
    }
    if (status.losses.whitespaceTexts > 0) {
      lost.push(
        t('convert.lost.whitespace', { count: formatNumber(status.losses.whitespaceTexts) }),
      );
    }
    if (lost.length > 0) {
      lines.push(t('convert.lost', { items: lost.join(t('convert.listSeparator')) }));
    }
  }
  const error = status?.kind === 'error' ? t(status.key, status.params) : null;

  return (
    <div class="convert">
      <section class="convert-section" aria-labelledby="convert-to-xml">
        <h3 id="convert-to-xml" class="convert-heading">
          {t('convert.toXml')}
        </h3>
        <p class="convert-line">{t('convert.toXmlHint')}</p>
        <div class="convert-toolbar">
          <button type="button" disabled={!canExport || busy} onClick={onExport}>
            {t('convert.saveXml')}
          </button>
        </div>
      </section>
      <section class="convert-section" aria-labelledby="convert-from-xml">
        <h3 id="convert-from-xml" class="convert-heading">
          {t('convert.fromXml')}
        </h3>
        <div class="convert-toolbar">
          <label class="field">
            <span>{t('convert.mapping')}</span>
            <select
              value={settings.mapping}
              aria-describedby="convert-mapping-hint"
              onChange={(event) =>
                onSettings({ ...settings, mapping: event.currentTarget.value as XmlMapping })
              }
            >
              <option value="xpath">{t('convert.mapping.xpath')}</option>
              <option value="jsonml">{t('convert.mapping.jsonml')}</option>
            </select>
          </label>
          <label class="field">
            <input
              type="checkbox"
              checked={settings.dropWhitespace}
              disabled={settings.mapping !== 'jsonml'}
              onChange={(event) =>
                onSettings({ ...settings, dropWhitespace: event.currentTarget.checked })
              }
            />
            <span>{t('convert.dropWhitespace')}</span>
          </label>
          <button type="button" disabled={busy} onClick={() => inputRef.current?.click()}>
            {t('convert.openXml')}
          </button>
          <input
            ref={inputRef}
            type="file"
            accept=".xml,application/xml,text/xml"
            class="visually-hidden"
            tabIndex={-1}
            aria-hidden="true"
            data-testid="xml-input"
            onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = '';
              if (file) {
                onConvertFile(file);
              }
            }}
          />
        </div>
        <p id="convert-mapping-hint" class="convert-line">
          {t(`convert.mappingHint.${settings.mapping}`)}
        </p>
        <form
          class="convert-paste"
          onSubmit={(event) => {
            event.preventDefault();
            if (xmlText.trim() !== '' && !busy) {
              onConvertText();
            }
          }}
        >
          <label class="convert-label" for="convert-xml-text">
            {t('convert.xmlText')}
          </label>
          <textarea
            id="convert-xml-text"
            class="convert-text"
            rows={4}
            spellcheck={false}
            value={xmlText}
            onInput={(event) => onXmlText(event.currentTarget.value)}
          />
          <div class="convert-toolbar">
            <button type="submit" disabled={xmlText.trim() === '' || busy}>
              {t('convert.convertText')}
            </button>
          </div>
        </form>
      </section>
      <div role="status" aria-live="polite" class="convert-status">
        {busy ? <p class="convert-line">{t('convert.running')}</p> : null}
        {error ? <p class="convert-line is-error">{error}</p> : null}
        {lines.map((line) => (
          <p key={line} class="convert-line">
            {line}
          </p>
        ))}
      </div>
    </div>
  );
}
