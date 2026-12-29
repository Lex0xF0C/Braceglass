import { describe, expect, it } from 'vitest';
import { DocumentClient, WorkerRequestError, type WorkerLike } from './client';
import { DocumentEngine } from './engine';
import { handleRequest } from './handler';
import type { WorkerEnvelope, WorkerReply } from './protocol';

/** Runs the engine in-process; `stall` makes the fake never answer. */
class FakeWorker implements WorkerLike {
  onmessage: ((event: MessageEvent<WorkerReply>) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  terminated = false;
  stall = false;
  private readonly engine = new DocumentEngine();

  postMessage(message: WorkerEnvelope): void {
    if (this.stall) {
      return;
    }
    const reply: WorkerReply = {
      requestId: message.requestId,
      ok: true,
      result: handleRequest(this.engine, message.request),
    };
    queueMicrotask(() => this.onmessage?.({ data: reply } as MessageEvent<WorkerReply>));
  }

  terminate(): void {
    this.terminated = true;
  }
}

describe('DocumentClient', () => {
  it('round-trips requests through the worker', async () => {
    const workers: FakeWorker[] = [];
    const client = new DocumentClient(() => {
      const worker = new FakeWorker();
      workers.push(worker);
      return worker;
    });
    const summary = await client.open({ type: 'text', text: '{"a": [1]}' }, 'auto');
    expect(summary.ok).toBe(true);
    const location = await client.locatePointer('/a/0', true);
    expect(location?.row).toBe(2);
    const window = await client.window(0, 10);
    expect(window.rows).toHaveLength(3);
    expect(await client.serialize(0, false)).toBe('{"a":[1]}');
    expect(workers).toHaveLength(1);
  });

  it('times out, terminates the worker, and recovers with a new one', async () => {
    const workers: FakeWorker[] = [];
    const client = new DocumentClient(
      () => {
        const worker = new FakeWorker();
        worker.stall = workers.length === 0;
        workers.push(worker);
        return worker;
      },
      { openTimeoutMs: 20 },
    );
    let error: unknown = null;
    try {
      await client.open({ type: 'text', text: '[]' }, 'auto');
    } catch (caught) {
      error = caught;
    }
    expect(error instanceof WorkerRequestError && error.reason).toBe('timeout');
    expect(workers[0]?.terminated).toBe(true);
    const summary = await client.open({ type: 'text', text: '[]' }, 'auto');
    expect(summary.ok).toBe(true);
    expect(workers).toHaveLength(2);
  });

  it('cancels an open that is still running when a new one starts', async () => {
    const workers: FakeWorker[] = [];
    const client = new DocumentClient(() => {
      const worker = new FakeWorker();
      worker.stall = workers.length === 0;
      workers.push(worker);
      return worker;
    });
    const first = client.open({ type: 'text', text: '[1]' }, 'auto');
    const second = client.open({ type: 'text', text: '[2]' }, 'auto');
    let reason = '';
    try {
      await first;
    } catch (caught) {
      reason = caught instanceof WorkerRequestError ? caught.reason : 'other';
    }
    expect(reason).toBe('cancelled');
    expect((await second).ok).toBe(true);
  });
});
