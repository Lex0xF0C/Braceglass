/**
 * CodeMirror 6 editor for JSON, mounted in an open ShadowRoot so that CodeMirror's styles go into
 * constructable stylesheets, which the strict CSP allows (adapted from XMLens `xmlEditor.ts`, MIT,
 * same maintainer; XMLens ADR-0005).
 */

import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import {
  bracketMatching,
  foldGutter,
  foldKeymap,
  HighlightStyle,
  syntaxHighlighting,
} from '@codemirror/language';
import { lintGutter, setDiagnostics, type Diagnostic as LintDiagnostic } from '@codemirror/lint';
import { highlightSelectionMatches, search, searchKeymap } from '@codemirror/search';
import {
  Compartment,
  EditorState,
  RangeSetBuilder,
  StateEffect,
  StateField,
  type Extension,
} from '@codemirror/state';
import {
  Decoration,
  drawSelection,
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  highlightSpecialChars,
  keymap,
  lineNumbers,
  placeholder,
} from '@codemirror/view';
import { tags } from '@lezer/highlight';
import { jsonStreamLanguage } from './jsonLanguage';

export interface EditorDiagnostic {
  readonly from: number;
  readonly to: number;
  readonly severity: 'error' | 'warning' | 'info';
  readonly message: string;
}

/** How much of the editor is active, chosen by the size tier. */
export type EditorMode = 'edit' | 'read-only';

export interface JsonEditor {
  getText(): string;
  setDocument(text: string, mode: EditorMode, highlight: boolean): void;
  /** Replaces the whole text as one undoable change (format, minify, sort keys). */
  replaceAll(text: string): void;
  select(from: number, to: number, focus: boolean): void;
  setDiagnostics(diagnostics: readonly EditorDiagnostic[]): void;
  /** Marks ranges (for example JSONPath results); an empty list clears them. */
  setHighlights(ranges: readonly { readonly from: number; readonly to: number }[]): void;
  setLabels(labels: { readonly ariaLabel: string; readonly placeholder: string }): void;
  focus(): void;
  destroy(): void;
}

export interface JsonEditorOptions {
  readonly host: HTMLElement;
  readonly ariaLabel: string;
  readonly placeholder: string;
  /**
   * Called after a user edit (not after `setDocument`). The text is not passed: building a string
   * of a multi-megabyte document on every keystroke is costly, so callers read it when needed.
   */
  readonly onChange: () => void;
  /** Called when the caret moves, with its 1-based line and column. */
  readonly onCaret: (offset: number, line: number, column: number) => void;
  /** Called when a file is dropped on the editor (instead of inserting its text). */
  readonly onFileDrop: (file: File) => void;
}

const highlightStyle = HighlightStyle.define([
  { tag: tags.propertyName, class: 'tok-key' },
  { tag: tags.string, class: 'tok-string' },
  { tag: tags.number, class: 'tok-number' },
  { tag: tags.bool, class: 'tok-literal' },
  { tag: tags.null, class: 'tok-literal' },
  { tag: tags.comment, class: 'tok-comment' },
  { tag: tags.invalid, class: 'tok-invalid' },
]);

const setHighlightsEffect = StateEffect.define<readonly { from: number; to: number }[]>();
const highlightMark = Decoration.mark({ class: 'cm-query-match' });

/** Query result marks; cleared when the document changes, because the offsets go stale. */
const highlightField = StateField.define({
  create: () => Decoration.none,
  update(value, transaction) {
    for (const effect of transaction.effects) {
      if (effect.is(setHighlightsEffect)) {
        const length = transaction.state.doc.length;
        const builder = new RangeSetBuilder<Decoration>();
        const sorted = [...effect.value].sort((a, b) => a.from - b.from || a.to - b.to);
        let last = -1;
        for (const range of sorted) {
          const from = Math.max(0, Math.min(range.from, length));
          const to = Math.max(from, Math.min(range.to, length));
          // Nested results (a container and its member) would overlap; keep the outer mark.
          if (to > from && from >= last) {
            builder.add(from, to, highlightMark);
            last = to;
          }
        }
        return builder.finish();
      }
    }
    return transaction.docChanged ? Decoration.none : value;
  },
  provide: (field) => EditorView.decorations.from(field),
});

/** Colors for the classes above; inside the ShadowRoot, so page CSS does not reach them. */
const theme = EditorView.theme({
  '&': {
    height: '100%',
    fontSize: '13px',
    color: 'var(--text-primary)',
    backgroundColor: 'var(--bg-surface)',
  },
  '.cm-scroller': {
    fontFamily:
      "ui-monospace, 'SFMono-Regular', Menlo, Consolas, 'Noto Sans Mono CJK JP', monospace",
    lineHeight: '1.5',
  },
  '.cm-gutters': {
    backgroundColor: 'var(--bg-chrome)',
    color: 'var(--text-secondary)',
    borderRight: '1px solid var(--border-color)',
  },
  '.cm-activeLine, .cm-activeLineGutter': { backgroundColor: 'var(--bg-active-line)' },
  '&.cm-focused': { outline: '2px solid var(--focus-ring)', outlineOffset: '-2px' },
  '.cm-selectionBackground, &.cm-focused .cm-selectionBackground': {
    backgroundColor: 'var(--bg-selection)',
  },
  '.tok-key': { color: 'var(--syntax-key)' },
  '.tok-string': { color: 'var(--syntax-string)' },
  '.tok-number': { color: 'var(--syntax-number)' },
  '.tok-literal': { color: 'var(--syntax-literal)' },
  '.tok-comment': { color: 'var(--syntax-comment)', fontStyle: 'italic' },
  '.tok-invalid': { color: 'var(--syntax-invalid)' },
  '.cm-placeholder': { color: 'var(--text-secondary)' },
  '.cm-query-match': {
    backgroundColor: 'var(--bg-query-match)',
    outline: '1px solid var(--border-query-match)',
  },
});

export function mountJsonEditor(options: JsonEditorOptions): JsonEditor {
  const { host } = options;
  const shadowRoot = host.shadowRoot ?? host.attachShadow({ mode: 'open' });
  const labels = new Compartment();
  let ariaLabel = options.ariaLabel;
  let placeholderText = options.placeholder;
  let applyingDocument = false;

  const labelExtension = (): Extension => [
    EditorView.contentAttributes.of({ 'aria-label': ariaLabel }),
    placeholder(placeholderText),
  ];

  const listener = EditorView.updateListener.of((update) => {
    if (update.docChanged && !applyingDocument) {
      options.onChange();
    }
    if (update.selectionSet || update.docChanged) {
      const head = update.state.selection.main.head;
      const line = update.state.doc.lineAt(head);
      options.onCaret(head, line.number, head - line.from + 1);
    }
  });

  const fileDrop = EditorView.domEventHandlers({
    dragover(event) {
      if (event.dataTransfer?.types.includes('Files')) {
        event.preventDefault();
        return true;
      }
      return false;
    },
    drop(event) {
      const file = event.dataTransfer?.files[0];
      if (!file) {
        return false;
      }
      event.preventDefault();
      options.onFileDrop(file);
      return true;
    },
  });

  const buildState = (doc: string, mode: EditorMode, highlight: boolean): EditorState =>
    EditorState.create({
      doc,
      extensions: [
        lineNumbers(),
        highlightActiveLineGutter(),
        highlightSpecialChars(),
        history(),
        foldGutter(),
        drawSelection(),
        highlightActiveLine(),
        bracketMatching(),
        highlightSelectionMatches(),
        lintGutter(),
        search({ top: true }),
        theme,
        highlight ? [jsonStreamLanguage, syntaxHighlighting(highlightStyle)] : [],
        // No indentWithTab: Tab must keep moving focus out of the editor (WCAG 2.1.2).
        keymap.of([...defaultKeymap, ...historyKeymap, ...foldKeymap, ...searchKeymap]),
        labels.of(labelExtension()),
        mode === 'read-only' ? [EditorState.readOnly.of(true)] : [],
        highlightField,
        fileDrop,
        listener,
      ],
    });

  const view = new EditorView({
    parent: shadowRoot,
    root: shadowRoot,
    state: buildState('', 'edit', true),
  });
  // The scroller is a tab stop so that a read-only editor (large files, not contenteditable) can be
  // scrolled by keyboard; axe also needs it, because it does not count contenteditable as focusable.
  view.scrollDOM.tabIndex = 0;

  return {
    getText: () => view.state.doc.toString(),
    setDocument(text, mode, highlight) {
      applyingDocument = true;
      try {
        view.setState(buildState(text, mode, highlight));
      } finally {
        applyingDocument = false;
      }
    },
    replaceAll(text) {
      view.dispatch({
        changes: { from: 0, to: view.state.doc.length, insert: text },
        selection: { anchor: 0 },
        scrollIntoView: true,
      });
    },
    select(from, to, focus) {
      const length = view.state.doc.length;
      const anchor = Math.max(0, Math.min(from, length));
      const head = Math.max(0, Math.min(to, length));
      view.dispatch({
        selection: { anchor, head },
        effects: EditorView.scrollIntoView(anchor, { y: 'center' }),
      });
      if (focus) {
        view.focus();
      }
    },
    setDiagnostics(diagnostics) {
      const length = view.state.doc.length;
      const lint: LintDiagnostic[] = diagnostics.map((d) => {
        const from = Math.max(0, Math.min(d.from, length));
        return {
          from,
          to: Math.max(from, Math.min(d.to, length)),
          severity: d.severity,
          message: d.message,
        };
      });
      view.dispatch(setDiagnostics(view.state, lint));
    },
    setHighlights(ranges) {
      view.dispatch({ effects: setHighlightsEffect.of(ranges) });
    },
    setLabels(next) {
      ariaLabel = next.ariaLabel;
      placeholderText = next.placeholder;
      view.dispatch({ effects: labels.reconfigure(labelExtension()) });
    },
    focus: () => view.focus(),
    destroy: () => view.destroy(),
  };
}
