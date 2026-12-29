import type { Diagnostic } from './diagnostics';
import { nodeAtOffset, nodePointer } from './navigate';
import { parseJson, type ParseOptions, type ParseResult } from './parse';

/**
 * Parses `source` and gives every diagnostic the JSON Pointer of the closest node, so that the
 * diagnostics list, the tree, and the editor can share one address (AGENTS.md §5).
 */
export function analyzeJson(source: string, options: ParseOptions = {}): ParseResult {
  const result = parseJson(source, options);
  if (!result.ok) {
    return result;
  }
  const { index } = result;
  const diagnostics: Diagnostic[] = result.diagnostics.map((diagnostic) => ({
    ...diagnostic,
    pointer: nodePointer(index, source, nodeAtOffset(index, diagnostic.range.start)),
  }));
  return { ...result, diagnostics };
}
