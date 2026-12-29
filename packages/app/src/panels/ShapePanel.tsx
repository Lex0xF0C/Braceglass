import type { KindMix, ShapeSummary } from '@braceglass/core';
import { useState } from 'preact/hooks';
import type { Translate } from '../i18nContext';

export interface ShapePanelProps {
  /** `undefined` while the summary is being computed, `null` without a parsed document. */
  readonly shape: ShapeSummary | null | undefined;
  readonly t: Translate;
  readonly formatNumber: (value: number) => string;
  readonly formatPercent: (value: number) => string;
  /** Message key for a count: `<key>.one` where the locale uses the singular. */
  readonly pluralKey: (key: string, count: number) => string;
  readonly onPointer: (pointer: string) => void;
  /** Runs the collection's pattern as a JSONPath query. */
  readonly onQuery: (pattern: string) => void;
}

const KINDS = ['object', 'array', 'string', 'number', 'boolean', 'null'] as const;

/** Key presence rates and type mixes across the items of arrays (plan: "Shape summary"). */
export function ShapePanel({
  shape,
  t,
  formatNumber,
  formatPercent,
  pluralKey,
  onPointer,
  onQuery,
}: ShapePanelProps) {
  const [selected, setSelected] = useState(0);
  if (shape === undefined) {
    return <p class="panel-empty">{t('shape.loading')}</p>;
  }
  if (shape === null) {
    return <p class="panel-empty">{t('shape.none')}</p>;
  }
  if (shape.collections.length === 0) {
    return <p class="panel-empty">{t('shape.empty')}</p>;
  }
  const position = Math.min(selected, shape.collections.length - 1);
  const collection = shape.collections[position];
  if (!collection) {
    return null;
  }
  const types = (mix: KindMix) =>
    KINDS.filter((kind) => mix[kind] > 0)
      .map((kind) =>
        t('shape.typeCount', { type: t(`kind.${kind}`), count: formatNumber(mix[kind]) }),
      )
      .join(', ');
  const objects = collection.kinds.object;

  return (
    <div class="shape">
      <div class="shape-header">
        <label class="field">
          <span>{t('shape.collection')}</span>
          <select
            value={String(position)}
            onChange={(event) => setSelected(Number(event.currentTarget.value))}
          >
            {shape.collections.map((entry, index) => (
              <option key={entry.pattern} value={String(index)}>
                {t(pluralKey('shape.collectionOption', entry.items), {
                  pattern: entry.pattern,
                  items: formatNumber(entry.items),
                })}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          class="link-button"
          onClick={() => onPointer(collection.examplePointer)}
        >
          {t('shape.showFirst')}
        </button>
        <button type="button" class="link-button" onClick={() => onQuery(collection.pattern)}>
          {t('shape.query')}
        </button>
      </div>
      <p class="shape-line">
        <code data-testid="shape-pattern">{collection.pattern}</code>
      </p>
      <p class="shape-line">
        {t('shape.items', { count: formatNumber(collection.items) })}
        {' · '}
        {t('shape.itemTypes', { types: types(collection.kinds) })}
      </p>
      {objects > 0 && collection.keys.length > 0 ? (
        <table class="data-table">
          <caption>{t('shape.keysCaption', { count: formatNumber(objects) })}</caption>
          <thead>
            <tr>
              <th scope="col">{t('shape.key')}</th>
              <th scope="col">{t('shape.present')}</th>
              <th scope="col">{t('shape.share')}</th>
              <th scope="col">{t('shape.types')}</th>
            </tr>
          </thead>
          <tbody>
            {collection.keys.map((entry) => (
              <tr key={entry.key}>
                <td>
                  <code>{entry.key === '' ? '""' : entry.key}</code>
                </td>
                <td class="numeric">{formatNumber(entry.count)}</td>
                <td class="numeric">{formatPercent(Math.min(1, entry.count / objects))}</td>
                <td>{types(entry.kinds)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
      {collection.otherKeys > 0 ? (
        <p class="shape-line">
          {t('shape.otherKeys', { count: formatNumber(collection.otherKeys) })}
        </p>
      ) : null}
      {shape.otherCollections > 0 ? (
        <p class="shape-line">
          {t('shape.otherCollections', { count: formatNumber(shape.otherCollections) })}
        </p>
      ) : null}
      {shape.truncated ? <p class="shape-line">{t('shape.truncated')}</p> : null}
    </div>
  );
}
