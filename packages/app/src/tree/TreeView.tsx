/**
 * Virtualized ARIA tree (WAI-ARIA tree pattern). The worker computes the visible rows; this
 * component only asks for the window it shows, so documents with millions of nodes stay cheap.
 * Heights are set through the CSSOM (`element.style`), which the CSP allows, never with inline
 * style attributes.
 */

import { NodeKind } from '@braceglass/core';
import type { TreeRow, TreeWindow } from '@braceglass/workers';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';

export const TREE_ROW_HEIGHT = 22;
const OVERSCAN = 12;

export interface TreeViewProps {
  /** Changes whenever the document or the expansion changes, so rows are fetched again. */
  readonly revision: number;
  readonly visibleRows: number;
  readonly selectedId: number | null;
  /** Row to scroll into view; the nonce lets the same row be requested twice. */
  readonly scrollRequest: { readonly row: number; readonly nonce: number } | null;
  readonly label: string;
  readonly fetchWindow: (start: number, count: number) => Promise<TreeWindow>;
  readonly onSelect: (row: TreeRow) => void;
  readonly onToggle: (row: TreeRow, expand: boolean) => void;
  /** Enter: show the node in the editor. */
  readonly onActivate: (row: TreeRow) => void;
  /** Left arrow on a collapsed or leaf row. */
  readonly onSelectParent: (row: TreeRow) => void;
  readonly describeRow: (row: TreeRow) => { label: string; value: string; valueClass: string };
}

function isExpandable(row: TreeRow): boolean {
  return (row.kind === NodeKind.Object || row.kind === NodeKind.Array) && row.childCount > 0;
}

export function TreeView(props: TreeViewProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const topRef = useRef<HTMLDivElement>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewport, setViewport] = useState(400);
  const [data, setData] = useState<TreeWindow>({ start: 0, rows: [], visibleRows: 0 });
  const focusPending = useRef(false);

  const start = Math.max(0, Math.floor(scrollTop / TREE_ROW_HEIGHT) - OVERSCAN);
  const count = Math.ceil(viewport / TREE_ROW_HEIGHT) + OVERSCAN * 2;

  useEffect(() => {
    const element = scrollRef.current;
    if (!element || typeof ResizeObserver === 'undefined') {
      return undefined;
    }
    const observer = new ResizeObserver(() => setViewport(element.clientHeight || 400));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    let cancelled = false;
    props
      .fetchWindow(start, count)
      .then((window) => {
        if (!cancelled) {
          setData(window);
        }
      })
      .catch(() => {
        // A newer document replaced this one; the next revision fetches again.
      });
    return () => {
      cancelled = true;
    };
  }, [props.revision, start, count]);

  useLayoutEffect(() => {
    if (topRef.current) {
      topRef.current.style.height = `${data.start * TREE_ROW_HEIGHT}px`;
    }
    if (bottomRef.current) {
      const below = Math.max(0, props.visibleRows - data.start - data.rows.length);
      bottomRef.current.style.height = `${below * TREE_ROW_HEIGHT}px`;
    }
    if (focusPending.current && props.selectedId !== null) {
      const element = scrollRef.current?.querySelector<HTMLElement>(
        `[data-node-id="${props.selectedId}"]`,
      );
      if (element) {
        element.focus({ preventScroll: true });
        focusPending.current = false;
      }
    }
  }, [data, props.visibleRows, props.selectedId]);

  useEffect(() => {
    const element = scrollRef.current;
    const request = props.scrollRequest;
    if (!element || !request || request.row < 0) {
      return;
    }
    const top = request.row * TREE_ROW_HEIGHT;
    if (
      top < element.scrollTop ||
      top + TREE_ROW_HEIGHT > element.scrollTop + element.clientHeight
    ) {
      element.scrollTop = Math.max(0, top - element.clientHeight / 2);
      setScrollTop(element.scrollTop);
    }
  }, [props.scrollRequest]);

  const rowPosition = (id: number | null): number => {
    const k = data.rows.findIndex((row) => row.id === id);
    return k < 0 ? -1 : data.start + k;
  };

  const moveTo = async (position: number) => {
    let target = Math.max(0, position);
    let row = target < props.visibleRows ? data.rows[target - data.start] : undefined;
    if (!row) {
      // Not rendered yet, or the expansion changed since the last render: ask the worker, which
      // handles requests in order and knows the current row count.
      const fetched = await props.fetchWindow(target, 1);
      if (fetched.rows.length === 0 && fetched.visibleRows > 0) {
        target = fetched.visibleRows - 1;
        row = (await props.fetchWindow(target, 1)).rows[0];
      } else {
        row = fetched.rows[0];
      }
    }
    if (row) {
      focusPending.current = true;
      props.onSelect(row);
      const element = scrollRef.current;
      if (element) {
        const top = target * TREE_ROW_HEIGHT;
        if (top < element.scrollTop) {
          element.scrollTop = top;
        } else if (top + TREE_ROW_HEIGHT > element.scrollTop + element.clientHeight) {
          element.scrollTop = top + TREE_ROW_HEIGHT - element.clientHeight;
        }
        setScrollTop(element.scrollTop);
      }
    }
  };

  const onKeyDown = (event: KeyboardEvent) => {
    // Act on the focused row: a click focuses a row before its selection comes back from the worker.
    const focused = (event.target as HTMLElement | null)?.closest<HTMLElement>('[data-node-id]');
    const focusedId = focused ? Number(focused.dataset.nodeId) : props.selectedId;
    const position = rowPosition(focusedId);
    const current = position >= 0 ? data.rows[position - data.start] : undefined;
    const page = Math.max(1, Math.floor(viewport / TREE_ROW_HEIGHT) - 1);
    let handled = true;
    switch (event.key) {
      case 'ArrowDown':
        void moveTo(position < 0 ? 0 : position + 1);
        break;
      case 'ArrowUp':
        void moveTo(position < 0 ? 0 : position - 1);
        break;
      case 'PageDown':
        void moveTo(Math.max(0, position) + page);
        break;
      case 'PageUp':
        void moveTo(Math.max(0, position) - page);
        break;
      case 'Home':
        void moveTo(0);
        break;
      case 'End':
        // Past the end on purpose: moveTo clamps to the worker's current row count.
        void moveTo(Number.MAX_SAFE_INTEGER);
        break;
      case 'ArrowRight':
        if (current && isExpandable(current)) {
          if (current.expanded) {
            void moveTo(position + 1);
          } else {
            props.onToggle(current, true);
          }
        }
        break;
      case 'ArrowLeft':
        if (current) {
          if (current.expanded) {
            props.onToggle(current, false);
          } else if (current.parent >= 0) {
            focusPending.current = true;
            props.onSelectParent(current);
          }
        }
        break;
      case 'Enter':
        if (current) {
          props.onActivate(current);
        }
        break;
      default:
        handled = false;
    }
    if (handled) {
      event.preventDefault();
    }
  };

  const tabStopId =
    props.selectedId !== null && data.rows.some((row) => row.id === props.selectedId)
      ? props.selectedId
      : (data.rows[0]?.id ?? null);

  return (
    <div
      ref={scrollRef}
      class="tree-scroll"
      onScroll={(event) => setScrollTop(event.currentTarget.scrollTop)}
    >
      <div role="tree" aria-label={props.label} class="tree" onKeyDown={onKeyDown}>
        <div ref={topRef} aria-hidden="true" />
        {data.rows.map((row) => {
          const described = props.describeRow(row);
          const expandable = isExpandable(row);
          return (
            <div
              key={row.id}
              role="treeitem"
              data-node-id={row.id}
              id={`tree-node-${row.id}`}
              class={`tree-row level-${Math.min(row.level, 32)}${row.id === props.selectedId ? ' is-selected' : ''}`}
              aria-level={row.level}
              aria-posinset={row.posInSet}
              aria-setsize={row.setSize}
              aria-selected={row.id === props.selectedId}
              {...(expandable ? { 'aria-expanded': row.expanded } : {})}
              tabIndex={row.id === tabStopId ? 0 : -1}
              onClick={() => props.onSelect(row)}
              onDblClick={() => expandable && props.onToggle(row, !row.expanded)}
            >
              <span
                class="tree-twisty"
                aria-hidden="true"
                onClick={(event) => {
                  if (expandable) {
                    event.stopPropagation();
                    props.onSelect(row);
                    props.onToggle(row, !row.expanded);
                  }
                }}
              >
                {expandable ? (row.expanded ? '▾' : '▸') : ''}
              </span>
              {described.label ? <span class="tree-key">{described.label}</span> : null}
              <span class={`tree-value ${described.valueClass}`}>{described.value}</span>
            </div>
          );
        })}
        <div ref={bottomRef} aria-hidden="true" />
      </div>
    </div>
  );
}
