/**
 * Receives a document from a page of the same origin that opened Braceglass, such as XMLens on the
 * same GitHub Pages site (plan: M4 "link from XMLens"). Protocol: docs/handoff.md.
 *
 * Only `postMessage` between windows of this origin is used: no network request, no URL payload.
 */

export const HANDOFF_HASH = '#receive';
export const HANDOFF_VERSION = 1;
/** How long Braceglass waits for the document after announcing that it is ready. */
const HANDOFF_TIMEOUT_MS = 30_000;
/** Largest document accepted through a hand-off (UTF-16 code units). */
export const MAX_HANDOFF_LENGTH = 128 * 1024 * 1024;

export interface HandoffDocument {
  readonly name: string;
  readonly mediaType: 'application/json' | 'application/xml';
  readonly text: string;
  /** For XML: how to convert it. */
  readonly mapping: 'xpath' | 'jsonml' | null;
}

/** Checks a message payload; returns null for anything that is not a valid hand-off. */
export function readHandoffMessage(data: unknown): HandoffDocument | null {
  if (typeof data !== 'object' || data === null) {
    return null;
  }
  const record = data as Record<string, unknown>;
  const { type, version, name, mediaType, text, mapping } = record;
  if (type !== 'braceglass:open' || version !== HANDOFF_VERSION) {
    return null;
  }
  if (typeof name !== 'string' || name.length === 0 || name.length > 255) {
    return null;
  }
  if (mediaType !== 'application/json' && mediaType !== 'application/xml') {
    return null;
  }
  if (typeof text !== 'string' || text.length > MAX_HANDOFF_LENGTH) {
    return null;
  }
  if (mapping !== undefined && mapping !== 'xpath' && mapping !== 'jsonml') {
    return null;
  }
  return {
    name: name.replace(/[/\\]/g, '_'),
    mediaType,
    text,
    mapping: mediaType === 'application/xml' ? (mapping ?? 'jsonml') : null,
  };
}

/**
 * When the page was opened with `#receive` by a window of the same origin, announces that it is
 * ready and calls `onDocument` with the first valid document. Returns a function that stops
 * listening.
 */
export function receiveHandoff(onDocument: (document: HandoffDocument) => void): () => void {
  const opener = window.opener as Window | null;
  if (window.location.hash !== HANDOFF_HASH || !opener) {
    return () => undefined;
  }
  const origin = window.location.origin;
  // Drop the marker so that a reload does not wait for another document.
  history.replaceState(null, '', window.location.pathname + window.location.search);
  let done = false;
  const stop = () => {
    done = true;
    window.removeEventListener('message', listener);
    clearTimeout(timer);
  };
  const listener = (event: MessageEvent) => {
    if (done || event.origin !== origin || event.source !== opener) {
      return;
    }
    const document = readHandoffMessage(event.data);
    if (document) {
      stop();
      onDocument(document);
    }
  };
  const timer = setTimeout(stop, HANDOFF_TIMEOUT_MS);
  window.addEventListener('message', listener);
  try {
    opener.postMessage({ type: 'braceglass:ready', version: HANDOFF_VERSION }, origin);
  } catch {
    // The opener is on another origin: nothing to receive.
    stop();
  }
  return stop;
}
