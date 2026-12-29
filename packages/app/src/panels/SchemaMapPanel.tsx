import type { SchemaGraphNode, SchemaMap } from '@braceglass/schema';
import { layoutGraph } from '@braceglass/viz';
import type { SchemaMapOutcome } from '@braceglass/workers';
import { useMemo } from 'preact/hooks';
import type { Translate } from '../i18nContext';
import { fitText } from '../treemap/model';

export type SchemaReadingView = 'references' | 'definitions' | 'required';

export interface SchemaMapPanelProps {
  readonly view: SchemaReadingView;
  /** `undefined` while reading, `null` without schema files. */
  readonly outcome: SchemaMapOutcome | null | undefined;
  readonly t: Translate;
  readonly tCount: (key: string, count: number) => string;
  readonly formatNumber: (value: number) => string;
}

/** Graph drawings above this many nodes are left out; the tables still list everything. */
const MAX_DRAWN_NODES = 150;
/** Rows listed per table. */
const MAX_ROWS = 1000;
const NODE_WIDTH = 180;

function nodeName(map: SchemaMap, node: SchemaGraphNode | undefined): string {
  if (!node) {
    return '';
  }
  if (node.kind === 'file' || map.files.length === 1) {
    return node.label;
  }
  return `${node.label} · ${map.files[node.file]?.name ?? ''}`;
}

/** Schema reading: the `$ref` graph, definitions, and required properties (plan: "Schema reading"). */
export function SchemaMapPanel({ view, outcome, t, tCount, formatNumber }: SchemaMapPanelProps) {
  const map = outcome?.ok ? outcome.map : null;
  const layout = useMemo(() => {
    if (!map || map.nodes.length > MAX_DRAWN_NODES) {
      return null;
    }
    const widths = map.nodes.map((node) =>
      Math.min(NODE_WIDTH, Math.max(60, [...node.label].length * 7 + 16)),
    );
    return layoutGraph(widths, map.edges, { nodeHeight: 24, layerGap: 72, nodeGap: 12 });
  }, [map]);

  if (outcome === null) {
    return <p class="schema-line">{t('schemaMap.none')}</p>;
  }
  if (outcome === undefined) {
    return (
      <p class="schema-status" role="status">
        {t('schemaMap.running')}
      </p>
    );
  }
  if (!outcome.ok) {
    const message =
      outcome.reason === 'schema-syntax'
        ? t('schema.error.schema-syntax', {
            file: outcome.file,
            line: formatNumber(outcome.line),
            column: formatNumber(outcome.column),
            message: t(outcome.messageKey, outcome.params),
          })
        : outcome.reason === 'invalid-schema'
          ? t('schema.error.invalid-schema', { detail: outcome.detail })
          : t('schemaMap.none');
    return (
      <p class="schema-status is-error" role="status">
        {message}
      </p>
    );
  }
  const resolved = outcome.map.references.filter((ref) => ref.unresolved === null).length;
  const truncated = outcome.map.truncated ? (
    <p class="schema-line">{t('schemaMap.truncated')}</p>
  ) : null;
  const yes = t('schemaMap.yes');
  const no = t('schemaMap.no');

  if (view === 'definitions') {
    const rows = outcome.map.definitions.slice(0, MAX_ROWS);
    return (
      <div class="schema-map">
        <p class="schema-status" role="status">
          {tCount('schemaMap.definitionCount', outcome.map.definitions.length)}
        </p>
        {truncated}
        {rows.length > 0 ? (
          <table class="data-table schema-table">
            <caption>{t('schemaMap.definitionsCaption')}</caption>
            <thead>
              <tr>
                <th scope="col">{t('schemaMap.column.name')}</th>
                <th scope="col">{t('schemaMap.column.file')}</th>
                <th scope="col">{t('schemaMap.column.pointer')}</th>
                <th scope="col">{t('schemaMap.column.title')}</th>
                <th scope="col">{t('schemaMap.column.type')}</th>
                <th scope="col">{t('schemaMap.column.referencedBy')}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((definition) => (
                <tr key={`${definition.file}:${definition.pointer}`}>
                  <th scope="row">
                    <code>{definition.name}</code>
                  </th>
                  <td>{outcome.map.files[definition.file]?.name}</td>
                  <td>
                    <code>{definition.pointer}</code>
                  </td>
                  <td>{definition.title ?? ''}</td>
                  <td>{definition.type ?? ''}</td>
                  <td class="numeric">{formatNumber(definition.referencedBy)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : null}
      </div>
    );
  }

  if (view === 'required') {
    const rows = outcome.map.required.slice(0, MAX_ROWS);
    return (
      <div class="schema-map">
        <p class="schema-status" role="status">
          {tCount('schemaMap.propertyCount', outcome.map.required.length)}
        </p>
        {outcome.map.requiredOnly > 0 ? (
          <p class="schema-line">
            {t('schemaMap.requiredOnly', { count: formatNumber(outcome.map.requiredOnly) })}
          </p>
        ) : null}
        {truncated}
        {rows.length > 0 ? (
          <table class="data-table schema-table">
            <caption>{t('schemaMap.requiredCaption')}</caption>
            <thead>
              <tr>
                <th scope="col">{t('schemaMap.column.schema')}</th>
                <th scope="col">{t('schemaMap.column.property')}</th>
                <th scope="col">{t('schemaMap.column.required')}</th>
                <th scope="col">{t('schemaMap.column.type')}</th>
                <th scope="col">{t('schemaMap.column.reference')}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row, position) => (
                <tr key={position}>
                  <td>
                    {nodeName(outcome.map, outcome.map.nodes[row.owner])}
                    <span class="schema-cell-note">
                      <code>{row.pointer === '' ? '#' : `#${row.pointer}`}</code>
                    </span>
                  </td>
                  <th scope="row">
                    <code>{row.property}</code>
                  </th>
                  <td class={row.required ? 'schema-required' : ''}>{row.required ? yes : no}</td>
                  <td>{row.type ?? ''}</td>
                  <td>{row.ref === null ? '' : <code>{row.ref}</code>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : null}
      </div>
    );
  }

  const refs = outcome.map.references.slice(0, MAX_ROWS);
  return (
    <div class="schema-map">
      <p class="schema-status" role="status">
        {t('schemaMap.referenceSummary', {
          count: formatNumber(outcome.map.references.length),
          resolved: formatNumber(resolved),
          unresolved: formatNumber(outcome.map.references.length - resolved),
        })}
      </p>
      {truncated}
      {layout && outcome.map.edges.length > 0 ? (
        <svg
          class="schema-graph"
          viewBox={`0 0 ${layout.width} ${layout.height}`}
          width={layout.width}
          height={layout.height}
          role="img"
          aria-labelledby="schema-graph-title"
          data-testid="schema-graph"
        >
          <title id="schema-graph-title">
            {t('schemaMap.graphTitle', {
              nodes: formatNumber(outcome.map.nodes.length),
              edges: formatNumber(outcome.map.edges.length),
            })}
          </title>
          <defs>
            <marker
              id="schema-arrow"
              viewBox="0 0 8 8"
              refX="8"
              refY="4"
              markerWidth="8"
              markerHeight="8"
              orient="auto-start-reverse"
            >
              <path d="M0,0 L8,4 L0,8 z" class="graph-arrow" />
            </marker>
          </defs>
          {layout.edges.map((edge, position) => (
            <path
              key={position}
              d={edge.path}
              class={`graph-edge${edge.back ? ' is-back' : ''}`}
              marker-end="url(#schema-arrow)"
            />
          ))}
          {outcome.map.nodes.map((node, position) => {
            const box = layout.nodes[position];
            if (!box) {
              return null;
            }
            return (
              <g key={position} class={`graph-node graph-${node.kind}`} data-node={node.label}>
                <rect x={box.x} y={box.y} width={box.width} height={box.height} />
                <text x={box.x + 6} y={box.y + 16}>
                  {fitText(node.label, box.width)}
                </text>
              </g>
            );
          })}
        </svg>
      ) : null}
      {!layout && outcome.map.nodes.length > MAX_DRAWN_NODES ? (
        <p class="schema-line">
          {t('schemaMap.tooManyNodes', { count: formatNumber(outcome.map.nodes.length) })}
        </p>
      ) : null}
      {refs.length > 0 ? (
        <table class="data-table schema-table">
          <caption>{t('schemaMap.referencesCaption')}</caption>
          <thead>
            <tr>
              <th scope="col">{t('schemaMap.column.from')}</th>
              <th scope="col">{t('schemaMap.column.reference')}</th>
              <th scope="col">{t('schemaMap.column.to')}</th>
              <th scope="col">{t('schemaMap.column.status')}</th>
            </tr>
          </thead>
          <tbody>
            {refs.map((ref, position) => (
              <tr key={position}>
                <td>
                  {nodeName(outcome.map, outcome.map.nodes[ref.from])}
                  <span class="schema-cell-note">
                    <code>{ref.pointer === '' ? '#' : `#${ref.pointer}`}</code>
                  </span>
                </td>
                <th scope="row">
                  <code>{ref.value}</code>
                  {ref.keyword === '$ref' ? null : (
                    <span class="schema-cell-note">{ref.keyword}</span>
                  )}
                </th>
                <td>
                  {ref.to === null ? '' : nodeName(outcome.map, outcome.map.nodes[ref.to])}
                  {ref.target ? (
                    <span class="schema-cell-note">
                      <code>{ref.target.pointer === '' ? '#' : `#${ref.target.pointer}`}</code>
                    </span>
                  ) : null}
                </td>
                <td class={ref.unresolved === null ? '' : 'schema-unresolved'}>
                  {t(`schemaMap.status.${ref.unresolved ?? 'resolved'}`)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p class="schema-line">{t('schemaMap.noReferences')}</p>
      )}
    </div>
  );
}
