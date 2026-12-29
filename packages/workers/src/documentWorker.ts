/**
 * Document worker entry point: parses and indexes documents off the main thread (AGENTS.md §4.2).
 */

import { DocumentEngine } from './engine';
import { handleRequest } from './handler';
import type { WorkerEnvelope, WorkerReply } from './protocol';

const engine = new DocumentEngine();
// Typed narrowly so that this file checks under both the DOM and the WebWorker libraries.
const scope = self as unknown as {
  addEventListener(type: 'message', listener: (event: MessageEvent<WorkerEnvelope>) => void): void;
  postMessage(message: WorkerReply): void;
};

scope.addEventListener('message', (event: MessageEvent<WorkerEnvelope>) => {
  const { requestId, request } = event.data;
  let reply: WorkerReply;
  try {
    reply = { requestId, ok: true, result: handleRequest(engine, request) };
  } catch (error) {
    reply = { requestId, ok: false, error: error instanceof Error ? error.message : String(error) };
  }
  scope.postMessage(reply);
});
