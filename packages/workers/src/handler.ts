import type { DocumentEngine } from './engine';
import type { WorkerRequest, WorkerResult } from './protocol';

/** Dispatches one request to the engine. Shared by the worker and the tests. */
export function handleRequest(engine: DocumentEngine, request: WorkerRequest): WorkerResult {
  switch (request.op) {
    case 'open':
      return { op: 'open', summary: engine.open(request.input, request.hint) };
    case 'window':
      return { op: 'window', window: engine.window(request.start, request.count) };
    case 'toggle':
      return { op: 'toggle', visibleRows: engine.toggle(request.id, request.expand) };
    case 'locateOffset':
      return { op: 'locate', location: engine.locateOffset(request.offset, request.reveal) };
    case 'locateNode':
      return { op: 'locate', location: engine.locateNode(request.id, request.reveal) };
    case 'locatePointer':
      return { op: 'locate', location: engine.locatePointer(request.pointer, request.reveal) };
    case 'serialize':
      return { op: 'serialize', text: engine.serialize(request.indent, request.sortKeys) };
    case 'shape':
      return { op: 'shape', shape: engine.shape() };
    case 'query':
      return { op: 'query', outcome: engine.query(request.text, request.maxHits) };
    case 'validate':
      return { op: 'validate', outcome: engine.validate(request.options) };
    case 'diff':
      return { op: 'diff', outcome: engine.diff(request.options) };
    case 'diffPatch':
      return { op: 'diffPatch', text: engine.diffPatch() };
    case 'tableCandidates':
      return { op: 'tableCandidates', candidates: engine.tableCandidates() };
    case 'table':
      return { op: 'table', outcome: engine.table(request.options) };
    case 'tableCsv':
      return { op: 'tableCsv', text: engine.tableCsv(request.options) };
    case 'treemap':
      return { op: 'treemap', outcome: engine.treemap(request.options) };
    case 'schemaMap':
      return { op: 'schemaMap', outcome: engine.schemaMap(request.schemas) };
    case 'toXml':
      return { op: 'toXml', outcome: engine.toXml(request.indent) };
    case 'fromXml':
      return { op: 'fromXml', outcome: engine.fromXml(request.options) };
  }
}
