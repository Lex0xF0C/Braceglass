/**
 * Typed client for the document worker, with cancellation and timeouts (AGENTS.md §4.2). A request
 * that times out, or an `open` that replaces one still running, terminates the worker; the next
 * request starts a fresh one.
 */

import type { FormatHint, ShapeSummary, TableCandidate } from '@braceglass/core';
import type {
  DiffOutcome,
  DiffRequestOptions,
  DocumentInput,
  FromXmlOutcome,
  FromXmlRequestOptions,
  NodeLocation,
  OpenSummary,
  QueryOutcome,
  SchemaFileInput,
  SchemaMapOutcome,
  TableCsvOptions,
  TableOutcome,
  TableRequestOptions,
  ToXmlOutcome,
  TreemapOutcome,
  TreemapRequestOptions,
  ValidateRequestOptions,
  ValidationOutcome,
  TreeWindow,
  WorkerEnvelope,
  WorkerReply,
  WorkerRequest,
  WorkerResult,
} from './protocol';

/** The subset of `Worker` the client needs; tests pass a fake. */
export interface WorkerLike {
  postMessage(message: WorkerEnvelope, transfer?: Transferable[]): void;
  terminate(): void;
  onmessage: ((event: MessageEvent<WorkerReply>) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
}

export class WorkerRequestError extends Error {
  readonly reason: 'timeout' | 'cancelled' | 'crashed' | 'failed';

  constructor(reason: 'timeout' | 'cancelled' | 'crashed' | 'failed', message: string) {
    super(message);
    this.name = 'WorkerRequestError';
    this.reason = reason;
  }
}

interface Pending {
  readonly resolve: (result: WorkerResult) => void;
  readonly reject: (error: WorkerRequestError) => void;
  readonly timer: ReturnType<typeof setTimeout>;
}

export interface DocumentClientOptions {
  /** Timeout for `open`, which parses the whole document. */
  readonly openTimeoutMs?: number;
  /** Timeout for every other request. */
  readonly requestTimeoutMs?: number;
}

export class DocumentClient {
  private worker: WorkerLike | null = null;
  private nextId = 1;
  private readonly pending = new Map<number, Pending>();
  private readonly openTimeoutMs: number;
  private readonly requestTimeoutMs: number;

  constructor(
    private readonly createWorker: () => WorkerLike,
    options: DocumentClientOptions = {},
  ) {
    this.openTimeoutMs = options.openTimeoutMs ?? 120_000;
    this.requestTimeoutMs = options.requestTimeoutMs ?? 20_000;
  }

  private ensureWorker(): WorkerLike {
    if (this.worker) {
      return this.worker;
    }
    const worker = this.createWorker();
    worker.onmessage = (event) => this.onReply(event.data);
    worker.onerror = (event) => {
      event.preventDefault();
      this.reset('crashed', event.message || 'Worker error');
    };
    this.worker = worker;
    return worker;
  }

  private onReply(reply: WorkerReply): void {
    const pending = this.pending.get(reply.requestId);
    if (!pending) {
      return;
    }
    this.pending.delete(reply.requestId);
    clearTimeout(pending.timer);
    if (reply.ok) {
      pending.resolve(reply.result);
    } else {
      pending.reject(new WorkerRequestError('failed', reply.error));
    }
  }

  /** Terminates the worker and rejects everything in flight. */
  reset(reason: 'timeout' | 'cancelled' | 'crashed', message: string): void {
    this.worker?.terminate();
    this.worker = null;
    for (const [id, pending] of this.pending) {
      clearTimeout(pending.timer);
      pending.reject(new WorkerRequestError(reason, message));
      this.pending.delete(id);
    }
  }

  private send(
    request: WorkerRequest,
    timeoutMs: number,
    transfer: Transferable[] = [],
  ): Promise<WorkerResult> {
    const worker = this.ensureWorker();
    const requestId = this.nextId;
    this.nextId += 1;
    return new Promise<WorkerResult>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.reset('timeout', `Worker request "${request.op}" timed out after ${timeoutMs} ms`);
      }, timeoutMs);
      this.pending.set(requestId, { resolve, reject, timer });
      worker.postMessage({ requestId, request }, transfer);
    });
  }

  /** Parses a document. An open still in flight is cancelled first. */
  async open(input: DocumentInput, hint: FormatHint): Promise<OpenSummary> {
    if (this.pending.size > 0) {
      this.reset('cancelled', 'Replaced by a newer document');
    }
    const transfer = input.type === 'bytes' ? [input.bytes] : [];
    const result = await this.send({ op: 'open', input, hint }, this.openTimeoutMs, transfer);
    if (result.op !== 'open') {
      throw new WorkerRequestError('failed', 'Unexpected reply');
    }
    return result.summary;
  }

  async window(start: number, count: number): Promise<TreeWindow> {
    const result = await this.send({ op: 'window', start, count }, this.requestTimeoutMs);
    if (result.op !== 'window') {
      throw new WorkerRequestError('failed', 'Unexpected reply');
    }
    return result.window;
  }

  async toggle(id: number, expand: boolean): Promise<number> {
    const result = await this.send({ op: 'toggle', id, expand }, this.requestTimeoutMs);
    if (result.op !== 'toggle') {
      throw new WorkerRequestError('failed', 'Unexpected reply');
    }
    return result.visibleRows;
  }

  private async locate(request: WorkerRequest): Promise<NodeLocation | null> {
    const result = await this.send(request, this.requestTimeoutMs);
    if (result.op !== 'locate') {
      throw new WorkerRequestError('failed', 'Unexpected reply');
    }
    return result.location;
  }

  locateOffset(offset: number, reveal: boolean): Promise<NodeLocation | null> {
    return this.locate({ op: 'locateOffset', offset, reveal });
  }

  locateNode(id: number, reveal: boolean): Promise<NodeLocation | null> {
    return this.locate({ op: 'locateNode', id, reveal });
  }

  locatePointer(pointer: string, reveal: boolean): Promise<NodeLocation | null> {
    return this.locate({ op: 'locatePointer', pointer, reveal });
  }

  async serialize(indent: number, sortKeys: boolean): Promise<string | null> {
    const result = await this.send({ op: 'serialize', indent, sortKeys }, this.openTimeoutMs);
    if (result.op !== 'serialize') {
      throw new WorkerRequestError('failed', 'Unexpected reply');
    }
    return result.text;
  }

  /** Shape summary of the open document, or `null` when it has a syntax error. */
  async shape(): Promise<ShapeSummary | null> {
    const result = await this.send({ op: 'shape' }, this.openTimeoutMs);
    if (result.op !== 'shape') {
      throw new WorkerRequestError('failed', 'Unexpected reply');
    }
    return result.shape;
  }

  /** Runs a JSONPath query on the open document. */
  async query(text: string, maxHits: number): Promise<QueryOutcome> {
    const result = await this.send({ op: 'query', text, maxHits }, this.openTimeoutMs);
    if (result.op !== 'query') {
      throw new WorkerRequestError('failed', 'Unexpected reply');
    }
    return result.outcome;
  }

  /** Validates the open document against the loaded schema files. */
  async validate(options: ValidateRequestOptions): Promise<ValidationOutcome> {
    const result = await this.send({ op: 'validate', options }, this.openTimeoutMs);
    if (result.op !== 'validate') {
      throw new WorkerRequestError('failed', 'Unexpected reply');
    }
    return result.outcome;
  }

  /** Compares the open document with another one. */
  async diff(options: DiffRequestOptions): Promise<DiffOutcome> {
    const result = await this.send({ op: 'diff', options }, this.openTimeoutMs);
    if (result.op !== 'diff') {
      throw new WorkerRequestError('failed', 'Unexpected reply');
    }
    return result.outcome;
  }

  /** JSON Patch (RFC 6902) of the last comparison, or `null` when there is none. */
  async diffPatch(): Promise<string | null> {
    const result = await this.send({ op: 'diffPatch' }, this.openTimeoutMs);
    if (result.op !== 'diffPatch') {
      throw new WorkerRequestError('failed', 'Unexpected reply');
    }
    return result.text;
  }

  /** Arrays of objects that can be shown as a table, or `null` without a parsed document. */
  async tableCandidates(): Promise<readonly TableCandidate[] | null> {
    const result = await this.send({ op: 'tableCandidates' }, this.openTimeoutMs);
    if (result.op !== 'tableCandidates') {
      throw new WorkerRequestError('failed', 'Unexpected reply');
    }
    return result.candidates;
  }

  /** One page of the table view of an array. */
  async table(options: TableRequestOptions): Promise<TableOutcome> {
    const result = await this.send({ op: 'table', options }, this.openTimeoutMs);
    if (result.op !== 'table') {
      throw new WorkerRequestError('failed', 'Unexpected reply');
    }
    return result.outcome;
  }

  /** The whole table of an array as CSV. */
  async tableCsv(options: TableCsvOptions): Promise<string | null> {
    const result = await this.send({ op: 'tableCsv', options }, this.openTimeoutMs);
    if (result.op !== 'tableCsv') {
      throw new WorkerRequestError('failed', 'Unexpected reply');
    }
    return result.text;
  }

  /** Subtree sizes below a value, for the treemap. */
  async treemap(options: TreemapRequestOptions): Promise<TreemapOutcome> {
    const result = await this.send({ op: 'treemap', options }, this.openTimeoutMs);
    if (result.op !== 'treemap') {
      throw new WorkerRequestError('failed', 'Unexpected reply');
    }
    return result.outcome;
  }

  /** Reference graph, definitions, and required properties of schema files. */
  async schemaMap(schemas: readonly SchemaFileInput[]): Promise<SchemaMapOutcome> {
    const result = await this.send({ op: 'schemaMap', schemas }, this.openTimeoutMs);
    if (result.op !== 'schemaMap') {
      throw new WorkerRequestError('failed', 'Unexpected reply');
    }
    return result.outcome;
  }

  /** The open document as the XML representation of JSON. */
  async toXml(indent: number): Promise<ToXmlOutcome> {
    const result = await this.send({ op: 'toXml', indent }, this.openTimeoutMs);
    if (result.op !== 'toXml') {
      throw new WorkerRequestError('failed', 'Unexpected reply');
    }
    return result.outcome;
  }

  /** Converts an XML document to JSON text; the open document is not changed. */
  async fromXml(options: FromXmlRequestOptions): Promise<FromXmlOutcome> {
    const transfer = options.input.type === 'bytes' ? [options.input.bytes] : [];
    const result = await this.send({ op: 'fromXml', options }, this.openTimeoutMs, transfer);
    if (result.op !== 'fromXml') {
      throw new WorkerRequestError('failed', 'Unexpected reply');
    }
    return result.outcome;
  }

  dispose(): void {
    this.reset('cancelled', 'Disposed');
  }
}
