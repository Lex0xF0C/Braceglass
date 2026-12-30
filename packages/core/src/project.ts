/**
 * Projects (plan: M4 "Projects"): several documents, the schema files loaded with them, and which
 * schema validates which document. A project is saved in the browser (IndexedDB) or exported as a
 * ZIP archive with a small manifest; this module holds the format, not the storage.
 */

export interface ProjectFile {
  readonly name: string;
  readonly text: string;
}

export interface ProjectDocument extends ProjectFile {
  /** Name of the main schema file for this document, or null. */
  readonly schema: string | null;
}

export interface Project {
  readonly name: string;
  readonly documents: readonly ProjectDocument[];
  readonly schemas: readonly ProjectFile[];
  /** Name of the document that was open, or null. */
  readonly active: string | null;
}

/** File name of the manifest at the root of an exported archive. */
export const PROJECT_MANIFEST = 'braceglass-project.json';
export const PROJECT_FORMAT = 'braceglass-project';
export const PROJECT_FORMAT_VERSION = 1;

const DOCUMENT_DIR = 'documents/';
const SCHEMA_DIR = 'schemas/';
const DOCUMENT_EXTENSION = /\.(?:json|jsonc|jsonl|ndjson|geojson)$/i;

/** A file name that is safe as one path segment. */
export function safeFileName(name: string): string {
  const cleaned = name.replace(/[/\\]/g, '_').replace(/^\.+/, '_').trim();
  return cleaned === '' ? '_' : cleaned;
}

/** Adds `-2`, `-3`, ... before the extension until `name` is not in `taken`. */
export function uniqueName(name: string, taken: ReadonlySet<string>): string {
  if (!taken.has(name)) {
    return name;
  }
  const dot = name.lastIndexOf('.');
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const extension = dot > 0 ? name.slice(dot) : '';
  for (let k = 2; ; k += 1) {
    const candidate = `${stem}-${k}${extension}`;
    if (!taken.has(candidate)) {
      return candidate;
    }
  }
}

interface ManifestEntry {
  readonly path: string;
  readonly schema?: string | null;
}

/** Files of the archive for `project`: the manifest first, then documents and schemas. */
export function projectArchiveFiles(project: Project): { path: string; text: string }[] {
  const manifest = {
    format: PROJECT_FORMAT,
    version: PROJECT_FORMAT_VERSION,
    name: project.name,
    active: project.active === null ? null : `${DOCUMENT_DIR}${project.active}`,
    documents: project.documents.map((document): ManifestEntry => ({
      path: `${DOCUMENT_DIR}${document.name}`,
      schema: document.schema === null ? null : `${SCHEMA_DIR}${document.schema}`,
    })),
    schemas: project.schemas.map((schema): ManifestEntry => ({
      path: `${SCHEMA_DIR}${schema.name}`,
    })),
  };
  return [
    { path: PROJECT_MANIFEST, text: `${JSON.stringify(manifest, null, 2)}\n` },
    ...project.documents.map((document) => ({
      path: `${DOCUMENT_DIR}${document.name}`,
      text: document.text,
    })),
    ...project.schemas.map((schema) => ({
      path: `${SCHEMA_DIR}${schema.name}`,
      text: schema.text,
    })),
  ];
}

export type ProjectFromFilesResult =
  | {
      readonly ok: true;
      readonly project: Project;
      /** Archive files that were not used (other types, or not listed in the manifest). */
      readonly skipped: readonly string[];
    }
  | { readonly ok: false; readonly code: 'invalid-manifest' | 'empty' };

function baseOf(path: string): string {
  return safeFileName(path.slice(path.lastIndexOf('/') + 1));
}

function readManifest(text: string): {
  name: string;
  active: string | null;
  documents: ManifestEntry[];
  schemas: ManifestEntry[];
} | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof value !== 'object' || value === null) {
    return null;
  }
  const record = value as Record<string, unknown>;
  if (record['format'] !== PROJECT_FORMAT || record['version'] !== PROJECT_FORMAT_VERSION) {
    return null;
  }
  const entries = (list: unknown): ManifestEntry[] | null => {
    if (!Array.isArray(list)) {
      return null;
    }
    const result: ManifestEntry[] = [];
    for (const item of list) {
      if (typeof item !== 'object' || item === null) {
        return null;
      }
      const path = (item as Record<string, unknown>)['path'];
      const schema = (item as Record<string, unknown>)['schema'];
      if (
        typeof path !== 'string' ||
        (schema !== undefined && schema !== null && typeof schema !== 'string')
      ) {
        return null;
      }
      result.push({ path, schema: typeof schema === 'string' ? schema : null });
    }
    return result;
  };
  const documents = entries(record['documents']);
  const schemas = entries(record['schemas']);
  const name = record['name'];
  const active = record['active'];
  if (
    !documents ||
    !schemas ||
    (active !== null && active !== undefined && typeof active !== 'string')
  ) {
    return null;
  }
  return {
    name: typeof name === 'string' ? name : '',
    active: typeof active === 'string' ? active : null,
    documents,
    schemas,
  };
}

/**
 * Builds a project from archive files. With a manifest, its lists decide; without one, files under
 * `schemas/` or named `*.schema.json` are schemas and other JSON files are documents.
 */
export function projectFromFiles(
  files: readonly { path: string; text: string }[],
  fallbackName: string,
): ProjectFromFilesResult {
  const byPath = new Map(files.map((file) => [file.path, file.text]));
  const manifestText = byPath.get(PROJECT_MANIFEST);
  const used = new Set<string>();
  const documents: ProjectDocument[] = [];
  const schemas: ProjectFile[] = [];
  const documentNames = new Set<string>();
  const schemaNames = new Set<string>();
  /** Archive path → name in the project. */
  const schemaPaths = new Map<string, string>();
  let name = fallbackName;
  let active: string | null = null;

  const addSchema = (path: string, text: string) => {
    const schemaName = uniqueName(baseOf(path), schemaNames);
    schemaNames.add(schemaName);
    schemaPaths.set(path, schemaName);
    schemas.push({ name: schemaName, text });
    used.add(path);
  };

  if (manifestText !== undefined) {
    const manifest = readManifest(manifestText);
    if (!manifest) {
      return { ok: false, code: 'invalid-manifest' };
    }
    used.add(PROJECT_MANIFEST);
    name = manifest.name.trim() === '' ? fallbackName : manifest.name;
    for (const entry of manifest.schemas) {
      const text = byPath.get(entry.path);
      if (text !== undefined && !used.has(entry.path)) {
        addSchema(entry.path, text);
      }
    }
    for (const entry of manifest.documents) {
      const text = byPath.get(entry.path);
      if (text === undefined || used.has(entry.path)) {
        continue;
      }
      const documentName = uniqueName(baseOf(entry.path), documentNames);
      documentNames.add(documentName);
      documents.push({
        name: documentName,
        text,
        schema: entry.schema ? (schemaPaths.get(entry.schema) ?? null) : null,
      });
      used.add(entry.path);
      if (entry.path === manifest.active) {
        active = documentName;
      }
    }
  } else {
    for (const file of files) {
      if (file.path.startsWith(SCHEMA_DIR) || /\.schema\.json$/i.test(file.path)) {
        addSchema(file.path, file.text);
      }
    }
    for (const file of files) {
      if (used.has(file.path) || !DOCUMENT_EXTENSION.test(file.path)) {
        continue;
      }
      const documentName = uniqueName(baseOf(file.path), documentNames);
      documentNames.add(documentName);
      documents.push({ name: documentName, text: file.text, schema: null });
      used.add(file.path);
    }
  }
  if (documents.length === 0 && schemas.length === 0) {
    return { ok: false, code: 'empty' };
  }
  return {
    ok: true,
    project: { name, documents, schemas, active: active ?? documents[0]?.name ?? null },
    skipped: files.map((file) => file.path).filter((path) => !used.has(path)),
  };
}
