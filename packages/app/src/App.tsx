import {
  NodeKind,
  formatMessage,
  SUPPORTED_LOCALES,
  type FormatHint,
  type LocaleCode,
  type MessageParams,
  type Project,
  type ProjectDocument,
  safeFileName,
  type ShapeSummary,
  type TableCandidate,
} from '@braceglass/core';
import {
  DocumentClient,
  MAX_DIFF_LENGTH,
  MAX_VALIDATE_LENGTH,
  MAX_XML_LENGTH,
  WorkerRequestError,
  type DiffOutcome,
  type DocumentInput,
  type FromXmlOutcome,
  type LocatedChange,
  type LocatedIssue,
  type LocatedDiagnostic,
  type NodeLocation,
  type OpenSummary,
  type PathStep,
  type QueryHit,
  type QueryOutcome,
  type SchemaFileInput,
  type SchemaMapOutcome,
  type TableOutcome,
  type TreemapOutcome,
  type ValidationOutcome,
  type TreeRow,
} from '@braceglass/workers';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { CATALOGS } from './catalogs';
import { APP_VERSION, DOCS_URL, DOCS_URL_JA, SOURCE_URL } from './constants';
import {
  formatHintForFileName,
  reparseDelayMs,
  tierForLength,
  TIER_LIMITS,
  type SizeTier,
} from './document';
import { baseName, downloadBlob, downloadText } from './download';
import { receiveHandoff } from './handoff';
import { mountJsonEditor, type JsonEditor } from './editor/jsonEditor';
import type { Translate } from './i18nContext';
import { Breadcrumb } from './panels/Breadcrumb';
import { ConvertPanel, type ConvertSettings, type ConvertStatus } from './panels/ConvertPanel';
import { DiffPanel } from './panels/DiffPanel';
import { ProblemsPanel } from './panels/ProblemsPanel';
import { ProjectPanel, type ProjectStatus } from './panels/ProjectPanel';
import { exportProjectZip, importProjectZip } from './project/archive';
import {
  deleteProject,
  listProjects,
  loadProject,
  saveProject,
  type SavedProjectInfo,
} from './project/store';
import { QueryPanel } from './panels/QueryPanel';
import { SchemaMapPanel } from './panels/SchemaMapPanel';
import { SchemaPanel, type SchemaSettings, type SchemaView } from './panels/SchemaPanel';
import { ShapePanel } from './panels/ShapePanel';
import { StatsPanel } from './panels/StatsPanel';
import { TablePanel, type CsvSettings } from './panels/TablePanel';
import { TreemapPanel, type TreemapView } from './panels/TreemapPanel';
import {
  TREEMAP_HEIGHT,
  TREEMAP_WIDTH,
  drawTreemap,
  layoutItems,
  toTreemapItem,
  treemapSvg,
} from './treemap/model';
import { TreeView } from './tree/TreeView';

export interface AppProps {
  readonly initialLocale: LocaleCode;
}

interface DocumentState {
  readonly name: string | null;
  readonly hint: FormatHint;
  readonly tier: SizeTier;
  readonly summary: OpenSummary | null;
}

interface Notice {
  readonly kind: 'info' | 'error';
  readonly key: string;
  readonly params?: MessageParams;
}

type BottomTab =
  | 'problems'
  | 'stats'
  | 'shape'
  | 'table'
  | 'treemap'
  | 'query'
  | 'schema'
  | 'diff'
  | 'convert'
  | 'project';
const BOTTOM_TABS: readonly BottomTab[] = [
  'problems',
  'stats',
  'shape',
  'table',
  'treemap',
  'query',
  'schema',
  'diff',
  'convert',
  'project',
];

/** Query results listed (and marked in the editor) at most. */
const MAX_QUERY_HITS = 1000;
/** Validation issues listed at most. */
const MAX_SCHEMA_ISSUES = 1000;
/** Rows per page of the table view. */
const TABLE_PAGE_SIZE = 100;
/** Columns shown at most in the table view (the CSV has all of them). */
const MAX_TABLE_COLUMNS = 100;
/** Treemap limits: children per container and values in the whole map. */
const TREEMAP_MAX_CHILDREN = 40;
const TREEMAP_MAX_NODES = 1500;
/** Changes listed at most (the JSON Patch export has all of them). */
const MAX_DIFF_CHANGES = 1000;
/** Largest schema file accepted. */
const MAX_SCHEMA_FILE = 8 * 1024 * 1024;
/** Largest document added to a project, and largest project. */
const MAX_PROJECT_DOCUMENT = 48 * 1024 * 1024;
const MAX_PROJECT_SIZE = 128 * 1024 * 1024;

const ACCEPT = '.json,.jsonc,.jsonl,.ndjson,.geojson,.xml,application/json,text/plain';

function createClient(): DocumentClient {
  return new DocumentClient(
    () =>
      new Worker(new URL('../../workers/src/documentWorker.ts', import.meta.url), {
        type: 'module',
      }),
  );
}

export function App({ initialLocale }: AppProps) {
  const [locale, setLocale] = useState<LocaleCode>(initialLocale);
  const [doc, setDoc] = useState<DocumentState>({
    name: null,
    hint: 'auto',
    tier: 'full',
    summary: null,
  });
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [revision, setRevision] = useState(0);
  const [visibleRows, setVisibleRows] = useState(0);
  const [location, setLocation] = useState<NodeLocation | null>(null);
  const [scrollRequest, setScrollRequest] = useState<{ row: number; nonce: number } | null>(null);
  const [caret, setCaret] = useState<{ line: number; column: number } | null>(null);
  const [bottomTab, setBottomTab] = useState<BottomTab>('problems');
  /** Shape summary for `summary`; `data` is undefined while it is being computed. */
  const [shape, setShape] = useState<{
    readonly summary: OpenSummary;
    readonly data: ShapeSummary | null | undefined;
  } | null>(null);
  const [queryText, setQueryText] = useState('');
  /** `undefined` while a query runs. */
  const [queryOutcome, setQueryOutcome] = useState<QueryOutcome | null | undefined>(null);
  const [schemaFiles, setSchemaFiles] = useState<readonly SchemaFileInput[]>([]);
  const [schemaSettings, setSchemaSettings] = useState<SchemaSettings>({
    main: 0,
    draft: 'auto',
    assertFormat: true,
  });
  /** `undefined` while validating. */
  const [validation, setValidation] = useState<ValidationOutcome | null | undefined>(null);
  const [schemaView, setSchemaView] = useState<SchemaView>('validate');
  /** Reading of `files` (graph, definitions, required properties); `undefined` while reading. */
  const [schemaMap, setSchemaMap] = useState<{
    readonly files: readonly SchemaFileInput[];
    readonly outcome: SchemaMapOutcome | undefined;
  } | null>(null);
  /** Validate again after each parse once the user has asked for validation. */
  const revalidate = useRef(false);
  const schemaRef = useRef({ files: schemaFiles, settings: schemaSettings });
  schemaRef.current = { files: schemaFiles, settings: schemaSettings };
  /** Document to compare with (the right side of the diff). */
  const [diffOther, setDiffOther] = useState<{
    readonly name: string;
    readonly text: string;
    readonly hint: FormatHint;
  } | null>(null);
  const [arrayKey, setArrayKey] = useState('');
  /** `undefined` while comparing. */
  const [diffOutcome, setDiffOutcome] = useState<DiffOutcome | null | undefined>(null);
  /** Arrays that can be shown as a table, found for `summary`; `data` is undefined meanwhile. */
  const [tableCandidates, setTableCandidates] = useState<{
    readonly summary: OpenSummary;
    readonly data: readonly TableCandidate[] | null | undefined;
  } | null>(null);
  /** `undefined` while a page loads. */
  const [tableOutcome, setTableOutcome] = useState<TableOutcome | null | undefined>(null);
  /** Array shown in the table, kept across parses. */
  const tablePointer = useRef<string | null>(null);
  const [csvSettings, setCsvSettings] = useState<CsvSettings>({
    protectFormulas: true,
    byteOrderMark: true,
  });
  /** Treemap of the value at `treemapPointer`, for `summary`; `undefined` while measuring. */
  const [treemap, setTreemap] = useState<{
    readonly summary: OpenSummary;
    readonly outcome: TreemapOutcome | undefined;
  } | null>(null);
  const [treemapPointer, setTreemapPointer] = useState('');
  const [treemapDepth, setTreemapDepth] = useState(2);
  const [treemapView, setTreemapView] = useState<TreemapView>('chart');
  const [convertSettings, setConvertSettings] = useState<ConvertSettings>({
    mapping: 'xpath',
    dropWhitespace: true,
  });
  const convertSettingsRef = useRef(convertSettings);
  convertSettingsRef.current = convertSettings;
  const [xmlText, setXmlText] = useState('');
  const [convertStatus, setConvertStatus] = useState<ConvertStatus | null>(null);
  const [project, setProject] = useState<{
    readonly name: string;
    readonly documents: readonly ProjectDocument[];
    readonly active: string | null;
  }>({ name: '', documents: [], active: null });
  const projectRef = useRef(project);
  projectRef.current = project;
  const [savedProjects, setSavedProjects] = useState<readonly SavedProjectInfo[] | null>(null);
  const [projectStatus, setProjectStatus] = useState<ProjectStatus | null>(null);
  const [projectBusy, setProjectBusy] = useState(false);
  /** Compare again after each parse once the user has compared. */
  const recompare = useRef(false);
  const diffRef = useRef({ other: diffOther, arrayKey });
  diffRef.current = { other: diffOther, arrayKey };

  const aboutRef = useRef<HTMLDialogElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const editorHostRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<JsonEditor | null>(null);
  const clientRef = useRef<DocumentClient | null>(null);
  const docRef = useRef(doc);
  docRef.current = doc;
  const reparseTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const caretTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const nonce = useRef(0);
  const lastCaret = useRef<number | null>(null);

  const t: Translate = (key, params) => formatMessage(CATALOGS[locale], key, params, CATALOGS.en);
  const tRef = useRef(t);
  tRef.current = t;
  const numberFormat = useMemo(() => new Intl.NumberFormat(locale), [locale]);
  const decimalFormat = useMemo(
    () => new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }),
    [locale],
  );
  const pluralRules = useMemo(() => new Intl.PluralRules(locale), [locale]);
  const percentFormat = useMemo(
    () => new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 1 }),
    [locale],
  );
  const dateFormat = useMemo(
    () => new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }),
    [locale],
  );
  const formatNumber = (value: number) => numberFormat.format(value);
  const formatPercent = (value: number) => percentFormat.format(value);
  /** Uses `<key>.one` when `count` takes the singular in this locale and the key exists. */
  const pluralKey = (key: string, count: number) => {
    const singular = `${key}.one`;
    return pluralRules.select(count) === 'one' && singular in CATALOGS[locale] ? singular : key;
  };
  const tCount = (key: string, count: number) =>
    t(pluralKey(key, count), { count: formatNumber(count) });

  const formatSize = (length: number) => {
    if (length >= 1024 * 1024) {
      return t('size.mb', { value: decimalFormat.format(length / (1024 * 1024)) });
    }
    if (length >= 1024) {
      return t('size.kb', { value: decimalFormat.format(length / 1024) });
    }
    return t('size.chars', { value: formatNumber(length) });
  };

  const client = (): DocumentClient => {
    clientRef.current ??= createClient();
    return clientRef.current;
  };

  useEffect(() => {
    document.documentElement.lang = locale;
    document.title = t('app.title');
    editorRef.current?.setLabels({
      ariaLabel: t('editor.label'),
      placeholder: t('editor.placeholder'),
    });
    applyEditorDiagnostics(docRef.current.summary);
  }, [locale]);

  // Summarize the shape when its tab is shown, once per parsed document.
  useEffect(() => {
    const current = doc.summary;
    if (bottomTab !== 'shape' || !current?.ok || shape?.summary === current) {
      return;
    }
    setShape({ summary: current, data: undefined });
    client()
      .shape()
      .then((data) => {
        if (docRef.current.summary === current) {
          setShape({ summary: current, data });
        }
      })
      .catch((error: unknown) => {
        setShape(null);
        reportFailure(error);
      });
  }, [bottomTab, doc.summary]);

  // Find arrays for the table when its tab is shown, once per parsed document.
  useEffect(() => {
    const current = doc.summary;
    if (bottomTab !== 'table' || !current?.ok || tableCandidates?.summary === current) {
      return;
    }
    setTableCandidates({ summary: current, data: undefined });
    client()
      .tableCandidates()
      .then((data) => {
        if (docRef.current.summary !== current) {
          return;
        }
        setTableCandidates({ summary: current, data });
        const pointer = tablePointer.current ?? data?.[0]?.pointer;
        if (pointer !== undefined) {
          showTable(pointer, 0, data?.[0]?.pointer ?? null);
        }
      })
      .catch((error: unknown) => {
        setTableCandidates(null);
        reportFailure(error);
      });
  }, [bottomTab, doc.summary]);

  // Read the schema files when a reading view is shown, once per set of files.
  useEffect(() => {
    if (
      bottomTab !== 'schema' ||
      schemaView === 'validate' ||
      schemaFiles.length === 0 ||
      schemaMap?.files === schemaFiles
    ) {
      return;
    }
    const files = schemaFiles;
    setSchemaMap({ files, outcome: undefined });
    client()
      .schemaMap(files)
      .then((outcome) => {
        if (schemaRef.current.files === files) {
          setSchemaMap({ files, outcome });
        }
      })
      .catch((error: unknown) => {
        setSchemaMap(null);
        reportFailure(error);
      });
  }, [bottomTab, schemaView, schemaFiles]);

  // Measure the treemap when its tab is shown, for the current document, value, and depth.
  useEffect(() => {
    const current = doc.summary;
    if (bottomTab !== 'treemap' || !current?.ok) {
      return;
    }
    setTreemap({ summary: current, outcome: undefined });
    const request = (pointer: string): Promise<TreemapOutcome> =>
      client().treemap({
        pointer,
        depth: treemapDepth,
        maxChildren: TREEMAP_MAX_CHILDREN,
        maxNodes: TREEMAP_MAX_NODES,
      });
    request(treemapPointer)
      .then((outcome) =>
        // A value that is gone after an edit falls back to the whole document.
        !outcome.ok && treemapPointer !== '' ? request('') : outcome,
      )
      .then((outcome) => {
        if (docRef.current.summary === current) {
          setTreemap({ summary: current, outcome });
        }
      })
      .catch((error: unknown) => {
        setTreemap(null);
        reportFailure(error);
      });
  }, [bottomTab, doc.summary, treemapPointer, treemapDepth]);

  // List the projects saved in this browser when the Project tab is shown.
  useEffect(() => {
    if (bottomTab === 'project') {
      refreshSaved();
    }
  }, [bottomTab]);

  // Validate again after a new parse, when the user has validated before.
  useEffect(() => {
    if (revalidate.current && doc.summary?.ok && schemaRef.current.files.length > 0) {
      runValidation();
    }
  }, [doc.summary]);

  // Compare again after a new parse, when the user has compared before.
  useEffect(() => {
    if (recompare.current && doc.summary?.ok && diffRef.current.other) {
      runDiff();
    }
  }, [doc.summary]);

  // Mark query results in the editor.
  useEffect(() => {
    const editor = editorRef.current;
    if (!editor) {
      return;
    }
    const hits = queryOutcome?.ok && doc.tier !== 'huge' ? queryOutcome.hits : [];
    editor.setHighlights(hits.map((hit) => ({ from: hit.keyStart ?? hit.start, to: hit.end })));
  }, [queryOutcome, doc.tier]);

  // Receive a document from a same-origin page that opened Braceglass (docs/handoff.md).
  useEffect(
    () =>
      receiveHandoff((received) => {
        setNotice({ kind: 'info', key: 'notice.handoff', params: { name: received.name } });
        if (received.mediaType === 'application/xml') {
          const settings = { ...convertSettingsRef.current, mapping: received.mapping ?? 'jsonml' };
          setConvertSettings(settings);
          setBottomTab('convert');
          void convertXml(
            { type: 'text', text: received.text },
            received.name,
            `${baseName(received.name, 'converted')}.json`,
            settings,
          );
          return;
        }
        void openFile(new File([received.text], received.name, { type: 'application/json' }));
      }),
    [],
  );

  // Mount the editor once.
  useEffect(() => {
    const host = editorHostRef.current;
    if (!host) {
      return undefined;
    }
    const editor = mountJsonEditor({
      host,
      ariaLabel: tRef.current('editor.label'),
      placeholder: tRef.current('editor.placeholder'),
      onChange: () => scheduleReparse(),
      onCaret: (offset, line, column) => scheduleCaretSync(offset, line, column),
      onFileDrop: (file) => void openFile(file),
    });
    editorRef.current = editor;
    return () => {
      editor.destroy();
      clientRef.current?.dispose();
    };
  }, []);

  function applyEditorDiagnostics(summary: OpenSummary | null) {
    const editor = editorRef.current;
    if (!editor) {
      return;
    }
    if (!summary || docRef.current.tier !== 'full') {
      editor.setDiagnostics([]);
      return;
    }
    editor.setDiagnostics(
      summary.diagnostics.map((d) => ({
        from: d.range.start,
        to: d.range.end,
        severity: d.severity,
        message: tRef.current(d.messageKey, d.params),
      })),
    );
  }

  function applySummary(summary: OpenSummary) {
    // Query results refer to the previous parse.
    setQueryOutcome(null);
    setValidation(null);
    setDiffOutcome(null);
    setTableOutcome(null);
    setDoc((previous) => ({ ...previous, summary }));
    docRef.current = { ...docRef.current, summary };
    applyEditorDiagnostics(summary);
    setVisibleRows(summary.ok ? summary.visibleRows : 0);
    setRevision((value) => value + 1);
    if (!summary.ok) {
      setLocation(null);
      setBottomTab('problems');
    }
  }

  function reportFailure(error: unknown) {
    if (error instanceof WorkerRequestError && error.reason === 'cancelled') {
      return;
    }
    const reason = error instanceof WorkerRequestError ? error.reason : 'failed';
    setNotice({ kind: 'error', key: `notice.worker.${reason}` });
  }

  function scheduleReparse() {
    if (reparseTimer.current) {
      clearTimeout(reparseTimer.current);
    }
    const editor = editorRef.current;
    if (docRef.current.tier !== 'full' || !editor) {
      return;
    }
    reparseTimer.current = setTimeout(
      () => {
        reparseTimer.current = null;
        const text = editor.getText();
        if (text.length === 0) {
          setDoc((previous) => ({ ...previous, summary: null }));
          docRef.current = { ...docRef.current, summary: null };
          applyEditorDiagnostics(null);
          setVisibleRows(0);
          setLocation(null);
          return;
        }
        client()
          .open({ type: 'text', text }, docRef.current.hint)
          .then((summary) => {
            applySummary(summary);
            // The caret usually moved while the parse was pending; locate it in the new tree.
            if (summary.ok && lastCaret.current !== null) {
              return client()
                .locateOffset(lastCaret.current, true)
                .then((found) => showLocation(found, true));
            }
            return undefined;
          })
          .catch(reportFailure);
      },
      reparseDelayMs(docRef.current.summary?.length ?? 0),
    );
  }

  function showLocation(found: NodeLocation | null, scroll: boolean) {
    setLocation(found);
    if (!found) {
      return;
    }
    setVisibleRows(found.visibleRows);
    setRevision((value) => value + 1);
    if (scroll && found.row >= 0) {
      nonce.current += 1;
      setScrollRequest({ row: found.row, nonce: nonce.current });
    }
  }

  function scheduleCaretSync(offset: number, line: number, column: number) {
    setCaret({ line, column });
    lastCaret.current = offset;
    if (caretTimer.current) {
      clearTimeout(caretTimer.current);
    }
    caretTimer.current = setTimeout(() => {
      if (!docRef.current.summary?.ok) {
        return;
      }
      client()
        .locateOffset(offset, true)
        .then((found) => showLocation(found, true))
        .catch(reportFailure);
    }, 120);
  }

  async function openFile(file: File) {
    if (/\.xml$/i.test(file.name)) {
      // XML is converted (with the mapping chosen in the Convert tab) instead of parsed as JSON.
      setBottomTab('convert');
      await convertXmlFile(file);
      return;
    }
    const hint = formatHintForFileName(file.name);
    const tier = tierForLength(file.size);
    if (tier === 'too-large') {
      setNotice({
        kind: 'error',
        key: 'notice.tooLarge',
        params: {
          name: file.name,
          size: formatSize(file.size),
          limit: formatSize(TIER_LIMITS.huge),
        },
      });
      return;
    }
    setBusy(true);
    setNotice({ kind: 'info', key: 'notice.opening', params: { name: file.name } });
    try {
      const bytes = await file.arrayBuffer();
      const editor = editorRef.current;
      const next: DocumentState = { name: file.name, hint, tier, summary: null };
      setDoc(next);
      docRef.current = next;
      setLocation(null);
      setCaret(null);
      lastCaret.current = null;
      if (editor) {
        // Decode for the editor before the bytes are transferred to the worker.
        const text =
          tier === 'huge' ? '' : new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes);
        editor.setDocument(text, tier === 'full' ? 'edit' : 'read-only', tier === 'full');
      }
      const summary = await client().open({ type: 'bytes', bytes }, hint);
      applySummary(summary);
      setNotice({
        kind: 'info',
        key: summary.ok ? `notice.opened.${tier}` : 'notice.openedWithError',
        params: { name: file.name, ms: formatNumber(Math.round(summary.timings.parseMs)) },
      });
    } catch (error) {
      reportFailure(error);
    } finally {
      setBusy(false);
    }
  }

  async function rewrite(indent: number, sortKeys: boolean, key: string) {
    const editor = editorRef.current;
    if (!editor || !docRef.current.summary?.ok || docRef.current.tier !== 'full') {
      return;
    }
    try {
      if (reparseTimer.current) {
        // Parse pending edits first so that the rewrite starts from the text on screen.
        clearTimeout(reparseTimer.current);
        reparseTimer.current = null;
        applySummary(
          await client().open({ type: 'text', text: editor.getText() }, docRef.current.hint),
        );
      }
      const summary = docRef.current.summary;
      if (!summary?.ok) {
        return;
      }
      const text = await client().serialize(indent, sortKeys);
      if (text !== null) {
        editor.replaceAll(text);
        const hadComments = (summary.diagnosticCounts['strict.comment'] ?? 0) > 0;
        setNotice({ kind: 'info', key: hadComments ? `${key}.commentsRemoved` : key });
      }
    } catch (error) {
      reportFailure(error);
    }
  }

  function selectInEditor(found: NodeLocation | null, focus: boolean) {
    if (found && docRef.current.tier !== 'huge') {
      editorRef.current?.select(found.keyStart ?? found.start, found.end, focus);
    }
  }

  function selectRow(row: TreeRow) {
    client()
      .locateNode(row.id, false)
      .then((found) => {
        setLocation(found);
        selectInEditor(found, false);
      })
      .catch(reportFailure);
  }

  function revealNode(id: number, focusEditor: boolean) {
    client()
      .locateNode(id, true)
      .then((found) => {
        showLocation(found, true);
        selectInEditor(found, focusEditor);
      })
      .catch(reportFailure);
  }

  function revealPointer(pointer: string) {
    client()
      .locatePointer(pointer, true)
      .then((found) => {
        showLocation(found, true);
        selectInEditor(found, false);
      })
      .catch(reportFailure);
  }

  function runQuery(text: string) {
    const current = docRef.current.summary;
    if (!current?.ok) {
      return;
    }
    setQueryOutcome(undefined);
    client()
      .query(text, MAX_QUERY_HITS)
      .then((outcome) => {
        if (docRef.current.summary === current) {
          setQueryOutcome(outcome);
        }
      })
      .catch((error: unknown) => {
        setQueryOutcome(null);
        reportFailure(error);
      });
  }

  function runValidation() {
    const current = docRef.current.summary;
    const { files, settings } = schemaRef.current;
    if (!current?.ok || files.length === 0) {
      return;
    }
    revalidate.current = true;
    setValidation(undefined);
    client()
      .validate({
        schemas: files,
        main: Math.min(settings.main, files.length - 1),
        draft: settings.draft,
        assertFormat: settings.assertFormat,
        maxIssues: MAX_SCHEMA_ISSUES,
      })
      .then((outcome) => {
        if (docRef.current.summary === current) {
          setValidation(outcome);
        }
      })
      .catch((error: unknown) => {
        setValidation(null);
        reportFailure(error);
      });
  }

  async function loadSchemas(picked: readonly File[]) {
    const tooLarge = picked.find((file) => file.size > MAX_SCHEMA_FILE);
    if (tooLarge) {
      setNotice({
        kind: 'error',
        key: 'notice.schemaTooLarge',
        params: { name: tooLarge.name, limit: formatSize(MAX_SCHEMA_FILE) },
      });
      return;
    }
    try {
      const loaded = await Promise.all(
        picked.map(async (file) => ({ name: file.name, text: await file.text() })),
      );
      // A file with the same name replaces the earlier one.
      const names = new Set(loaded.map((file) => file.name));
      const next = [...schemaRef.current.files.filter((file) => !names.has(file.name)), ...loaded];
      schemaRef.current = { ...schemaRef.current, files: next };
      setSchemaFiles(next);
      setValidation(null);
      setNotice({
        kind: 'info',
        key: 'notice.schemasLoaded',
        params: { names: loaded.map((file) => file.name).join(', ') },
      });
    } catch {
      setNotice({ kind: 'error', key: 'notice.schemaReadFailed' });
    }
  }

  function clearSchemas() {
    revalidate.current = false;
    setSchemaFiles([]);
    setSchemaSettings((previous) => ({ ...previous, main: 0 }));
    setValidation(null);
  }

  function runDiff() {
    const current = docRef.current.summary;
    const { other, arrayKey: key } = diffRef.current;
    if (!current?.ok || !other) {
      return;
    }
    recompare.current = true;
    setDiffOutcome(undefined);
    client()
      .diff({
        text: other.text,
        hint: other.hint,
        arrayKey: key.trim(),
        maxChanges: MAX_DIFF_CHANGES,
      })
      .then((outcome) => {
        if (docRef.current.summary === current) {
          setDiffOutcome(outcome);
        }
      })
      .catch((error: unknown) => {
        setDiffOutcome(null);
        reportFailure(error);
      });
  }

  async function loadDiffDocument(file: File) {
    if (file.size > MAX_DIFF_LENGTH) {
      setNotice({
        kind: 'error',
        key: 'notice.diffTooLarge',
        params: { name: file.name, limit: formatSize(MAX_DIFF_LENGTH) },
      });
      return;
    }
    try {
      const text = new TextDecoder('utf-8', { ignoreBOM: true }).decode(await file.arrayBuffer());
      const other = { name: file.name, text, hint: formatHintForFileName(file.name) };
      diffRef.current = { ...diffRef.current, other };
      setDiffOther(other);
      setDiffOutcome(null);
      runDiff();
    } catch {
      setNotice({ kind: 'error', key: 'notice.diffReadFailed', params: { name: file.name } });
    }
  }

  function exportPatch() {
    client()
      .diffPatch()
      .then((text) => {
        if (text !== null) {
          const name = `${baseName(docRef.current.name, 'document')}.patch.json`;
          downloadText(name, text, 'application/json-patch+json');
          setNotice({ kind: 'info', key: 'notice.patchSaved', params: { name } });
        }
      })
      .catch(reportFailure);
  }

  /** Shows a page of the table; when the array is gone, falls back to `fallback`. */
  function showTable(pointer: string, offset: number, fallback: string | null = null) {
    const current = docRef.current.summary;
    if (!current?.ok) {
      return;
    }
    setTableOutcome(undefined);
    client()
      .table({ pointer, offset, limit: TABLE_PAGE_SIZE, maxColumns: MAX_TABLE_COLUMNS })
      .then((outcome) => {
        if (docRef.current.summary !== current) {
          return;
        }
        if (!outcome.ok && fallback !== null && fallback !== pointer) {
          showTable(fallback, 0);
          return;
        }
        tablePointer.current = outcome.ok ? outcome.pointer : tablePointer.current;
        setTableOutcome(outcome);
      })
      .catch((error: unknown) => {
        setTableOutcome(null);
        reportFailure(error);
      });
  }

  function exportCsv() {
    const pointer = tablePointer.current;
    if (pointer === null) {
      return;
    }
    client()
      .tableCsv({ pointer, ...csvSettings, valueHeader: t('table.valueColumn') })
      .then((text) => {
        if (text !== null) {
          const name = `${baseName(docRef.current.name, 'document')}.csv`;
          downloadText(name, text, 'text/csv');
          setNotice({ kind: 'info', key: 'notice.csvSaved', params: { name } });
        }
      })
      .catch(reportFailure);
  }

  const formatBytes = (bytes: number) => {
    if (bytes >= 1024 * 1024) {
      return t('size.mb', { value: decimalFormat.format(bytes / (1024 * 1024)) });
    }
    if (bytes >= 1024) {
      return t('size.kb', { value: decimalFormat.format(bytes / 1024) });
    }
    return t('size.bytes', { value: formatNumber(bytes) });
  };

  function exportTreemap(format: 'svg' | 'png') {
    const outcome = treemap?.summary === docRef.current.summary ? treemap?.outcome : undefined;
    if (!outcome?.ok) {
      return;
    }
    const root = toTreemapItem(outcome.root, {
      root: t('treemap.root'),
      others: (count) => t('treemap.others', { count: formatNumber(count) }),
    });
    const cells = layoutItems(root);
    const base = `${baseName(docRef.current.name, 'document')}-treemap`;
    if (format === 'svg') {
      const name = `${base}.svg`;
      const title = t('treemap.chartTitle', { name: root.label, size: formatBytes(root.bytes) });
      downloadText(name, treemapSvg(cells, title, formatBytes), 'image/svg+xml');
      setNotice({ kind: 'info', key: 'notice.imageSaved', params: { name } });
      return;
    }
    const scale = 2;
    const canvas = document.createElement('canvas');
    canvas.width = TREEMAP_WIDTH * scale;
    canvas.height = TREEMAP_HEIGHT * scale;
    const context = canvas.getContext('2d');
    if (!context) {
      setNotice({ kind: 'error', key: 'notice.imageFailed' });
      return;
    }
    drawTreemap(context, cells, formatBytes, scale);
    canvas.toBlob((blob) => {
      if (!blob) {
        setNotice({ kind: 'error', key: 'notice.imageFailed' });
        return;
      }
      const name = `${base}.png`;
      downloadBlob(name, blob);
      setNotice({ kind: 'info', key: 'notice.imageSaved', params: { name } });
    }, 'image/png');
  }

  function exportXml() {
    const summary = docRef.current.summary;
    if (!summary?.ok) {
      return;
    }
    setConvertStatus({ kind: 'busy' });
    client()
      .toXml(2)
      .then((outcome) => {
        if (!outcome.ok) {
          setConvertStatus({
            kind: 'error',
            key: `convert.error.${outcome.reason}`,
            params: { limit: formatSize(MAX_XML_LENGTH) },
          });
          return;
        }
        const name = `${baseName(docRef.current.name, 'document')}.xml`;
        downloadText(name, outcome.xml, 'application/xml');
        setConvertStatus({
          kind: 'saved',
          name,
          escaped: outcome.escaped,
          records: outcome.records,
          comments: (summary.diagnosticCounts['strict.comment'] ?? 0) > 0,
        });
      })
      .catch((error: unknown) => {
        setConvertStatus(null);
        reportFailure(error);
      });
  }

  function describeXmlFailure(outcome: Exclude<FromXmlOutcome, { ok: true }>): ConvertStatus {
    switch (outcome.reason) {
      case 'xml':
        return {
          kind: 'error',
          key: 'convert.error.xml',
          params: {
            line: formatNumber(outcome.line),
            column: formatNumber(outcome.column),
            message: t(`convert.error.code.${outcome.code}`, { name: outcome.name ?? '' }),
          },
        };
      case 'encoding':
        return {
          kind: 'error',
          key: 'convert.error.encoding',
          params: { encoding: outcome.encoding },
        };
      default:
        return {
          kind: 'error',
          key: 'convert.error.too-large',
          params: { limit: formatSize(MAX_XML_LENGTH) },
        };
    }
  }

  /** Converts XML to JSON and opens the result as the document. */
  async function convertXml(
    input: DocumentInput,
    source: string,
    target: string,
    settings: ConvertSettings = convertSettingsRef.current,
  ) {
    setConvertStatus({ kind: 'busy' });
    try {
      const outcome = await client().fromXml({
        input,
        mapping: settings.mapping,
        indent: 2,
        dropWhitespace: settings.dropWhitespace,
      });
      if (!outcome.ok) {
        setConvertStatus(describeXmlFailure(outcome));
        return;
      }
      await openFile(new File([outcome.json], target, { type: 'application/json' }));
      setConvertStatus({
        kind: 'converted',
        source,
        target,
        encoding: outcome.encoding,
        losses: outcome.losses,
      });
    } catch (error) {
      setConvertStatus(null);
      reportFailure(error);
    }
  }

  async function convertXmlFile(file: File) {
    if (file.size > MAX_XML_LENGTH) {
      setConvertStatus({
        kind: 'error',
        key: 'convert.error.too-large',
        params: { limit: formatSize(MAX_XML_LENGTH) },
      });
      return;
    }
    try {
      const bytes = await file.arrayBuffer();
      await convertXml(
        { type: 'bytes', bytes },
        file.name,
        `${baseName(file.name, 'converted')}.json`,
      );
    } catch {
      setConvertStatus({ kind: 'error', key: 'convert.error.read', params: { name: file.name } });
    }
  }

  function refreshSaved() {
    listProjects()
      .then(setSavedProjects)
      .catch(() => setSavedProjects(null));
  }

  function updateProject(next: typeof project) {
    projectRef.current = next;
    setProject(next);
  }

  /** The project's documents with the editor's text for the open one (if it belongs to the project). */
  function syncedDocuments(): readonly ProjectDocument[] {
    const current = projectRef.current;
    const editor = editorRef.current;
    if (
      current.active === null ||
      docRef.current.name !== current.active ||
      docRef.current.tier === 'huge' ||
      !editor
    ) {
      return current.documents;
    }
    const text = editor.getText();
    return current.documents.map((document) =>
      document.name === current.active ? { ...document, text } : document,
    );
  }

  function currentProject(): Project {
    const current = projectRef.current;
    return {
      name: current.name.trim() === '' ? t('project.untitled') : current.name.trim(),
      documents: syncedDocuments(),
      schemas: schemaRef.current.files,
      active: current.active,
    };
  }

  function projectTooLarge(documents: readonly ProjectDocument[]): boolean {
    const total = documents.reduce((sum, document) => sum + document.text.length, 0);
    if (total > MAX_PROJECT_SIZE) {
      setProjectStatus({
        kind: 'error',
        key: 'project.error.tooLarge',
        params: { limit: formatSize(MAX_PROJECT_SIZE) },
      });
      return true;
    }
    return false;
  }

  function addCurrentToProject() {
    const editor = editorRef.current;
    if (!editor || docRef.current.tier === 'huge') {
      return;
    }
    const name = safeFileName(docRef.current.name ?? 'untitled.json');
    const { files, settings } = schemaRef.current;
    const current = projectRef.current;
    const existing = current.documents.find((document) => document.name === name);
    const entry: ProjectDocument = {
      name,
      text: editor.getText(),
      schema: existing ? existing.schema : (files[settings.main]?.name ?? null),
    };
    const documents = existing
      ? current.documents.map((document) => (document.name === name ? entry : document))
      : [...current.documents, entry];
    if (projectTooLarge(documents)) {
      return;
    }
    if (docRef.current.name !== name) {
      setDoc((previous) => ({ ...previous, name }));
      docRef.current = { ...docRef.current, name };
    }
    updateProject({ ...current, documents, active: name });
    setProjectStatus({
      kind: 'info',
      key: existing ? 'project.updated' : 'project.added',
      params: { name },
    });
  }

  async function addFilesToProject(picked: readonly File[]) {
    const tooLarge = picked.find((file) => file.size > MAX_PROJECT_DOCUMENT);
    if (tooLarge) {
      setProjectStatus({
        kind: 'error',
        key: 'project.error.documentTooLarge',
        params: { name: tooLarge.name, limit: formatSize(MAX_PROJECT_DOCUMENT) },
      });
      return;
    }
    try {
      const decoder = new TextDecoder('utf-8', { ignoreBOM: true });
      const loaded = await Promise.all(
        picked.map(async (file) => ({
          name: safeFileName(file.name),
          text: decoder.decode(await file.arrayBuffer()),
        })),
      );
      const current = projectRef.current;
      const names = new Set(loaded.map((file) => file.name));
      const kept = current.documents.filter((document) => !names.has(document.name));
      const replaced = new Map(
        current.documents.map((document) => [document.name, document.schema]),
      );
      const documents = [
        ...kept,
        ...loaded.map((file) => ({ ...file, schema: replaced.get(file.name) ?? null })),
      ];
      if (projectTooLarge(documents)) {
        return;
      }
      updateProject({ ...current, documents });
      setProjectStatus({
        kind: 'info',
        key: 'project.filesAdded',
        params: { names: loaded.map((file) => file.name).join(', ') },
      });
    } catch {
      setProjectStatus({ kind: 'error', key: 'project.error.read' });
    }
  }

  /** Opens a project document in the editor and selects its schema. */
  async function openProjectDocument(name: string, documents = syncedDocuments()) {
    const document = documents.find((entry) => entry.name === name);
    if (!document) {
      return;
    }
    updateProject({ ...projectRef.current, documents, active: name });
    await openFile(new File([document.text], document.name, { type: 'application/json' }));
    const files = schemaRef.current.files;
    const main =
      document.schema === null ? -1 : files.findIndex((file) => file.name === document.schema);
    if (main >= 0) {
      const settings = { ...schemaRef.current.settings, main };
      schemaRef.current = { ...schemaRef.current, settings };
      setSchemaSettings(settings);
    }
  }

  function removeFromProject(name: string) {
    const current = projectRef.current;
    updateProject({
      ...current,
      documents: current.documents.filter((document) => document.name !== name),
      active: current.active === name ? null : current.active,
    });
    setProjectStatus({ kind: 'info', key: 'project.removed', params: { name } });
  }

  function setProjectSchema(name: string, schema: string | null) {
    const current = projectRef.current;
    updateProject({
      ...current,
      documents: current.documents.map((document) =>
        document.name === name ? { ...document, schema } : document,
      ),
    });
    if (name === current.active && docRef.current.name === name && schema !== null) {
      const main = schemaRef.current.files.findIndex((file) => file.name === schema);
      if (main >= 0) {
        const settings = { ...schemaRef.current.settings, main };
        schemaRef.current = { ...schemaRef.current, settings };
        setSchemaSettings(settings);
        setValidation(null);
      }
    }
  }

  function newProject() {
    if (projectRef.current.documents.length > 0 && !window.confirm(t('project.confirmNew'))) {
      return;
    }
    updateProject({ name: '', documents: [], active: null });
    clearSchemas();
    setProjectStatus({ kind: 'info', key: 'project.cleared' });
  }

  /** Replaces the project, its schema files, and the open document. */
  async function applyProject(next: Project, key: string) {
    updateProject({ name: next.name, documents: next.documents, active: next.active });
    revalidate.current = false;
    schemaRef.current = {
      files: next.schemas,
      settings: { ...schemaRef.current.settings, main: 0 },
    };
    setSchemaFiles(next.schemas);
    setSchemaSettings(schemaRef.current.settings);
    setValidation(null);
    if (next.active !== null) {
      await openProjectDocument(next.active, next.documents);
    }
    setProjectStatus({
      kind: 'info',
      key,
      params: {
        name: next.name,
        documents: formatNumber(next.documents.length),
        schemas: formatNumber(next.schemas.length),
      },
    });
  }

  async function exportProject() {
    setProjectBusy(true);
    try {
      const current = currentProject();
      const blob = await exportProjectZip(current);
      const name = `${safeFileName(current.name)}.zip`;
      downloadBlob(name, blob);
      setProjectStatus({ kind: 'info', key: 'project.exported', params: { name } });
    } catch {
      setProjectStatus({ kind: 'error', key: 'project.error.export' });
    } finally {
      setProjectBusy(false);
    }
  }

  async function importProject(file: File) {
    if (file.size > MAX_PROJECT_SIZE) {
      setProjectStatus({
        kind: 'error',
        key: 'project.error.tooLarge',
        params: { limit: formatSize(MAX_PROJECT_SIZE) },
      });
      return;
    }
    setProjectBusy(true);
    try {
      const outcome = await importProjectZip(
        await file.arrayBuffer(),
        baseName(file.name, 'project'),
      );
      if (!outcome.ok) {
        setProjectStatus({
          kind: 'error',
          key: `project.error.zip.${outcome.code}`,
          params: { name: outcome.name ?? file.name },
        });
        return;
      }
      await applyProject(outcome.project, 'project.imported');
      if (outcome.skipped.length > 0) {
        setProjectStatus({
          kind: 'info',
          key: 'project.importedSkipped',
          params: {
            name: outcome.project.name,
            documents: formatNumber(outcome.project.documents.length),
            schemas: formatNumber(outcome.project.schemas.length),
            skipped: outcome.skipped.join(', '),
          },
        });
      }
    } catch {
      setProjectStatus({ kind: 'error', key: 'project.error.read' });
    } finally {
      setProjectBusy(false);
    }
  }

  async function saveCurrentProject() {
    setProjectBusy(true);
    try {
      const current = currentProject();
      await saveProject(current);
      updateProject({ ...projectRef.current, name: current.name, documents: current.documents });
      setProjectStatus({ kind: 'info', key: 'project.saved', params: { name: current.name } });
      refreshSaved();
    } catch {
      setProjectStatus({ kind: 'error', key: 'project.error.storage' });
    } finally {
      setProjectBusy(false);
    }
  }

  async function openSavedProject(name: string) {
    setProjectBusy(true);
    try {
      const record = await loadProject(name);
      if (record) {
        await applyProject(record, 'project.loaded');
      }
    } catch {
      setProjectStatus({ kind: 'error', key: 'project.error.storage' });
    } finally {
      setProjectBusy(false);
    }
  }

  async function deleteSavedProject(name: string) {
    if (!window.confirm(t('project.confirmDelete', { name }))) {
      return;
    }
    try {
      await deleteProject(name);
      setProjectStatus({ kind: 'info', key: 'project.deleted', params: { name } });
      refreshSaved();
    } catch {
      setProjectStatus({ kind: 'error', key: 'project.error.storage' });
    }
  }

  function pickChange(change: LocatedChange) {
    revealPointer(change.anchor);
  }

  function pickIssue(issue: LocatedIssue) {
    revealPointer(issue.pointer);
  }

  function queryPattern(pattern: string) {
    setQueryText(pattern);
    setBottomTab('query');
    runQuery(pattern);
  }

  function pickHit(hit: QueryHit) {
    revealNode(hit.id, false);
  }

  function toggleRow(row: TreeRow, expand: boolean) {
    client()
      .toggle(row.id, expand)
      .then((rows) => {
        setVisibleRows(rows);
        setRevision((value) => value + 1);
      })
      .catch(reportFailure);
  }

  function pickDiagnostic(diagnostic: LocatedDiagnostic) {
    if (docRef.current.tier !== 'huge') {
      editorRef.current?.select(diagnostic.range.start, diagnostic.range.end, true);
    }
    if (docRef.current.summary?.ok && diagnostic.pointer !== undefined) {
      revealPointer(diagnostic.pointer);
    }
  }

  function copy(kind: 'pointer' | 'jsonPath', text: string) {
    navigator.clipboard
      .writeText(text)
      .then(() => setNotice({ kind: 'info', key: `notice.copied.${kind}` }))
      .catch(() => setNotice({ kind: 'error', key: 'notice.copyFailed' }));
  }

  function describeRow(row: TreeRow): { label: string; value: string; valueClass: string } {
    let label: string;
    if (row.level === 1) {
      label = doc.summary?.format === 'jsonl' ? t('tree.records') : t('tree.root');
    } else {
      label = row.key ?? `[${row.index ?? 0}]`;
    }
    switch (row.kind) {
      case NodeKind.Object:
        return {
          label,
          value: tCount('tree.object', row.childCount),
          valueClass: 'value-container',
        };
      case NodeKind.Array:
        return {
          label,
          value: tCount('tree.array', row.childCount),
          valueClass: 'value-container',
        };
      case NodeKind.String:
        return { label, value: row.preview, valueClass: 'value-string' };
      case NodeKind.Number:
        return { label, value: row.preview, valueClass: 'value-number' };
      default:
        return { label, value: row.preview, valueClass: 'value-literal' };
    }
  }

  const summary = doc.summary;
  const canRewrite = !busy && doc.tier === 'full' && summary?.ok === true;
  const formatLabel = summary ? t(`format.${summary.format}`) : null;

  return (
    <div
      class="workbench"
      onDragOver={(event) => {
        if (event.dataTransfer?.types.includes('Files')) {
          event.preventDefault();
        }
      }}
      onDrop={(event) => {
        const file = event.dataTransfer?.files[0];
        if (file) {
          event.preventDefault();
          void openFile(file);
        }
      }}
    >
      <header class="titlebar">
        <span class="titlebar-name">{t('app.title')}</span>
        <div class="titlebar-tools">
          <label class="field">
            <span>{t('toolbar.language')}</span>
            <select
              value={locale}
              onChange={(event) => setLocale(event.currentTarget.value as LocaleCode)}
            >
              {SUPPORTED_LOCALES.map((code) => (
                <option key={code} value={code}>
                  {t(`language.${code}`)}
                </option>
              ))}
            </select>
          </label>
          <button type="button" onClick={() => aboutRef.current?.showModal()}>
            {t('toolbar.about')}
          </button>
        </div>
      </header>

      <div class="toolbar" role="toolbar" aria-label={t('toolbar.label')}>
        <button type="button" onClick={() => fileInputRef.current?.click()} disabled={busy}>
          {t('toolbar.open')}
        </button>
        <input
          ref={fileInputRef}
          type="file"
          accept={ACCEPT}
          class="visually-hidden"
          tabIndex={-1}
          aria-hidden="true"
          data-testid="file-input"
          onChange={(event) => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = '';
            if (file) {
              void openFile(file);
            }
          }}
        />
        <span class="toolbar-separator" aria-hidden="true" />
        <button
          type="button"
          disabled={!canRewrite}
          onClick={() => void rewrite(2, false, 'notice.formatted')}
        >
          {t('toolbar.format')}
        </button>
        <button
          type="button"
          disabled={!canRewrite}
          onClick={() => void rewrite(0, false, 'notice.minified')}
        >
          {t('toolbar.minify')}
        </button>
        <button
          type="button"
          disabled={!canRewrite}
          onClick={() => void rewrite(2, true, 'notice.sorted')}
        >
          {t('toolbar.sortKeys')}
        </button>
        <p class={`notice notice-${notice?.kind ?? 'info'}`} role="status" aria-live="polite">
          {notice ? t(notice.key, notice.params) : ''}
        </p>
      </div>

      <main class="workspace">
        <section class="pane pane-editor" aria-label={t('pane.editor')}>
          <Breadcrumb
            location={location}
            t={t}
            onStep={(step: PathStep) => revealNode(step.id, false)}
            onCopy={copy}
          />
          <div
            ref={editorHostRef}
            class={`editor-host${doc.tier === 'huge' ? ' is-hidden' : ''}`}
            data-testid="editor"
          />
          {doc.tier === 'huge' ? <p class="pane-message">{t('editor.hiddenHuge')}</p> : null}
          {doc.tier === 'large' ? <p class="pane-note">{t('editor.readOnlyLarge')}</p> : null}
        </section>

        <section class="pane pane-tree" aria-label={t('pane.tree')}>
          {summary?.ok ? (
            <TreeView
              revision={revision}
              visibleRows={visibleRows}
              selectedId={location?.id ?? null}
              scrollRequest={scrollRequest}
              label={t('tree.label')}
              fetchWindow={(start, count) => client().window(start, count)}
              onSelect={selectRow}
              onToggle={toggleRow}
              onActivate={(row) => revealNode(row.id, true)}
              onSelectParent={(row) => revealNode(row.parent, false)}
              describeRow={describeRow}
            />
          ) : (
            <p class="pane-message">{summary ? t('tree.syntaxError') : t('workspace.empty')}</p>
          )}
        </section>

        <section class="pane pane-bottom">
          <div role="tablist" aria-label={t('panel.label')} class="tabs">
            {BOTTOM_TABS.map((tab, position) => (
              <button
                key={tab}
                type="button"
                role="tab"
                id={`tab-${tab}`}
                aria-controls={`panel-${tab}`}
                aria-selected={bottomTab === tab}
                tabIndex={bottomTab === tab ? 0 : -1}
                onClick={() => setBottomTab(tab)}
                onKeyDown={(event) => {
                  const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
                  const target =
                    event.key === 'Home'
                      ? 0
                      : event.key === 'End'
                        ? BOTTOM_TABS.length - 1
                        : (position + step + BOTTOM_TABS.length) % BOTTOM_TABS.length;
                  const next = BOTTOM_TABS[target];
                  if ((step !== 0 || event.key === 'Home' || event.key === 'End') && next) {
                    event.preventDefault();
                    setBottomTab(next);
                    document.getElementById(`tab-${next}`)?.focus();
                  }
                }}
              >
                {tab === 'problems' && summary
                  ? t('panel.problemsCount', { count: formatNumber(summary.diagnostics.length) })
                  : t(`panel.${tab}`)}
              </button>
            ))}
          </div>
          <div
            role="tabpanel"
            id={`panel-${bottomTab}`}
            aria-labelledby={`tab-${bottomTab}`}
            class="tabpanel"
            tabIndex={0}
          >
            {bottomTab === 'problems' ? (
              summary ? (
                <ProblemsPanel
                  diagnostics={summary.diagnostics}
                  counts={summary.diagnosticCounts}
                  t={t}
                  formatNumber={formatNumber}
                  onPick={pickDiagnostic}
                />
              ) : (
                <p class="panel-empty">{t('problems.noDocument')}</p>
              )
            ) : bottomTab === 'shape' ? (
              <ShapePanel
                shape={summary?.ok ? (shape?.summary === summary ? shape.data : undefined) : null}
                t={t}
                formatNumber={formatNumber}
                formatPercent={formatPercent}
                pluralKey={pluralKey}
                onPointer={revealPointer}
                onQuery={queryPattern}
              />
            ) : bottomTab === 'query' ? (
              <QueryPanel
                text={queryText}
                outcome={summary?.ok ? queryOutcome : null}
                canRun={summary?.ok === true}
                t={t}
                tCount={tCount}
                formatNumber={formatNumber}
                onText={setQueryText}
                onRun={runQuery}
                onClear={() => setQueryOutcome(null)}
                onPick={pickHit}
              />
            ) : bottomTab === 'schema' ? (
              <SchemaPanel
                files={schemaFiles}
                view={schemaView}
                onView={setSchemaView}
                reading={
                  schemaView === 'validate' ? null : (
                    <SchemaMapPanel
                      view={schemaView}
                      outcome={
                        schemaFiles.length === 0
                          ? null
                          : schemaMap?.files === schemaFiles
                            ? schemaMap.outcome
                            : undefined
                      }
                      t={t}
                      tCount={tCount}
                      formatNumber={formatNumber}
                    />
                  )
                }
                settings={schemaSettings}
                outcome={summary?.ok ? validation : null}
                canValidate={summary?.ok === true}
                maxLength={formatSize(MAX_VALIDATE_LENGTH)}
                t={t}
                tCount={tCount}
                formatNumber={formatNumber}
                onLoad={(picked) => void loadSchemas(picked)}
                onClear={clearSchemas}
                onSettings={(next) => {
                  setSchemaSettings(next);
                  setValidation(null);
                }}
                onValidate={runValidation}
                onPick={pickIssue}
              />
            ) : bottomTab === 'table' ? (
              <TablePanel
                candidates={
                  summary?.ok
                    ? tableCandidates?.summary === summary
                      ? tableCandidates.data
                      : undefined
                    : null
                }
                outcome={summary?.ok ? tableOutcome : null}
                pageSize={TABLE_PAGE_SIZE}
                csv={csvSettings}
                selection={location?.pointer ?? null}
                t={t}
                tCount={tCount}
                formatNumber={formatNumber}
                onShow={(pointer, offset) => showTable(pointer, offset)}
                onCsv={setCsvSettings}
                onExport={exportCsv}
                onPick={revealPointer}
              />
            ) : bottomTab === 'treemap' ? (
              <TreemapPanel
                outcome={
                  summary?.ok ? (treemap?.summary === summary ? treemap.outcome : undefined) : null
                }
                depth={treemapDepth}
                view={treemapView}
                selection={location?.pointer ?? null}
                t={t}
                formatNumber={formatNumber}
                formatPercent={formatPercent}
                formatBytes={formatBytes}
                onShow={setTreemapPointer}
                onDepth={setTreemapDepth}
                onView={setTreemapView}
                onReveal={revealPointer}
                onExport={exportTreemap}
              />
            ) : bottomTab === 'diff' ? (
              <DiffPanel
                otherName={diffOther?.name ?? null}
                arrayKey={arrayKey}
                outcome={summary?.ok ? diffOutcome : null}
                canCompare={summary?.ok === true}
                maxLength={formatSize(MAX_DIFF_LENGTH)}
                t={t}
                tCount={tCount}
                formatNumber={formatNumber}
                onLoad={(file) => void loadDiffDocument(file)}
                onArrayKey={(key) => {
                  setArrayKey(key);
                  diffRef.current = { ...diffRef.current, arrayKey: key };
                }}
                onCompare={runDiff}
                onExport={exportPatch}
                onPick={pickChange}
              />
            ) : bottomTab === 'project' ? (
              <ProjectPanel
                name={project.name}
                documents={project.documents}
                active={doc.name === project.active ? project.active : null}
                schemaNames={schemaFiles.map((file) => file.name)}
                canAdd={summary !== null && doc.tier !== 'huge'}
                saved={savedProjects}
                status={projectStatus}
                busy={projectBusy || busy}
                t={t}
                formatNumber={formatNumber}
                formatSize={formatSize}
                formatDate={(time) => dateFormat.format(new Date(time))}
                onName={(name) => updateProject({ ...projectRef.current, name })}
                onAddCurrent={addCurrentToProject}
                onAddFiles={(files) => void addFilesToProject(files)}
                onOpen={(name) => void openProjectDocument(name)}
                onRemove={removeFromProject}
                onSchema={setProjectSchema}
                onNew={newProject}
                onExport={() => void exportProject()}
                onImport={(file) => void importProject(file)}
                onSave={() => void saveCurrentProject()}
                onOpenSaved={(name) => void openSavedProject(name)}
                onDeleteSaved={(name) => void deleteSavedProject(name)}
              />
            ) : bottomTab === 'convert' ? (
              <ConvertPanel
                canExport={summary?.ok === true}
                settings={convertSettings}
                xmlText={xmlText}
                status={convertStatus}
                t={t}
                formatNumber={formatNumber}
                onExport={exportXml}
                onSettings={setConvertSettings}
                onXmlText={setXmlText}
                onConvertText={() =>
                  void convertXml(
                    { type: 'text', text: xmlText },
                    t('convert.pastedName'),
                    'converted.json',
                  )
                }
                onConvertFile={(file) => void convertXmlFile(file)}
              />
            ) : (
              <StatsPanel
                stats={summary?.ok ? summary.stats : null}
                profile={summary?.ok ? summary.profile : null}
                t={t}
                formatNumber={formatNumber}
                onPointer={revealPointer}
              />
            )}
          </div>
        </section>
      </main>

      <footer class="statusbar">
        <span class="statusbar-group">
          {formatLabel ? <span data-testid="format">{formatLabel}</span> : null}
          {summary?.ok && summary.profile ? (
            <span data-testid="profile">
              {t('profile.status', {
                name: t(`profile.name.${summary.profile.id}`),
                version: summary.profile.version,
              })}
            </span>
          ) : null}
          {summary ? <span>{formatSize(summary.length)}</span> : null}
          {summary ? <span data-testid="tier">{t(`tier.${doc.tier}`)}</span> : null}
          {summary ? (
            <span>
              {t('status.parseTime', { ms: formatNumber(Math.round(summary.timings.parseMs)) })}
            </span>
          ) : null}
          {summary?.invalidUtf8 ? (
            <span class="status-warning">{t('status.invalidUtf8')}</span>
          ) : null}
          {caret && doc.tier !== 'huge' ? (
            <span>
              {t('status.caret', {
                line: formatNumber(caret.line),
                column: formatNumber(caret.column),
              })}
            </span>
          ) : null}
          {busy ? <span>{t('status.busy')}</span> : null}
        </span>
        <span class="statusbar-group">
          <span>{t('status.localOnly')}</span>
          <span>{t('status.version', { version: APP_VERSION })}</span>
        </span>
      </footer>

      <dialog ref={aboutRef} class="about" aria-labelledby="about-title">
        <h2 id="about-title">{t('about.title')}</h2>
        <p>{t('about.description')}</p>
        <dl>
          <dt>{t('about.versionLabel')}</dt>
          <dd>{APP_VERSION}</dd>
          <dt>{t('about.licenseLabel')}</dt>
          <dd>{t('about.license')}</dd>
          <dt>{t('about.privacyLabel')}</dt>
          <dd>{t('about.privacy')}</dd>
          <dt>{t('about.storageLabel')}</dt>
          <dd>{t('about.storage')}</dd>
          <dt>{t('about.formatsLabel')}</dt>
          <dd>{t('about.formats')}</dd>
          <dt>{t('about.standardsLabel')}</dt>
          <dd>{t('about.standards')}</dd>
          <dt>{t('about.profilesLabel')}</dt>
          <dd>{t('about.profiles')}</dd>
          <dt>{t('about.limitsLabel')}</dt>
          <dd>
            {t('about.limits', {
              full: formatSize(TIER_LIMITS.full),
              large: formatSize(TIER_LIMITS.large),
              huge: formatSize(TIER_LIMITS.huge),
            })}
          </dd>
        </dl>
        <p>
          <a href="./THIRD_PARTY_NOTICES.md">{t('about.notices')}</a>
          {' · '}
          <a
            href={locale === 'ja' ? DOCS_URL_JA : DOCS_URL}
            rel="noopener noreferrer"
            target="_blank"
          >
            {t('about.docs')}
          </a>
          {' · '}
          <a href={SOURCE_URL} rel="noopener noreferrer" target="_blank">
            {t('about.source')}
          </a>
        </p>
        <form method="dialog">
          <button type="submit">{t('about.close')}</button>
        </form>
      </dialog>
    </div>
  );
}
