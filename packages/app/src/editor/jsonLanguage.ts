/**
 * JSON / JSONC highlighting for CodeMirror as a stream tokenizer. Braceglass parses documents with
 * its own parser in a worker (ADR-0003), so the editor only needs token colors, not a syntax tree;
 * a stream tokenizer avoids a second grammar package (ADR-0004).
 */

import { StreamLanguage, type StringStream } from '@codemirror/language';

interface JsonTokenState {
  inBlockComment: boolean;
}

/** Pure tokenizer, exported for tests. Returns a CodeMirror token style name or `null`. */
export function readJsonToken(stream: StringStream, state: JsonTokenState): string | null {
  if (state.inBlockComment) {
    if (stream.skipTo('*/')) {
      stream.match('*/');
      state.inBlockComment = false;
    } else {
      stream.skipToEnd();
    }
    return 'comment';
  }
  if (stream.eatSpace()) {
    return null;
  }
  if (stream.match('//')) {
    stream.skipToEnd();
    return 'comment';
  }
  if (stream.match('/*')) {
    state.inBlockComment = true;
    return readJsonToken(stream, state) ?? 'comment';
  }
  const ch = stream.peek();
  if (ch === '"') {
    stream.next();
    let escaped = false;
    for (let next = stream.next(); next !== undefined; next = stream.next()) {
      if (next === '"' && !escaped) {
        break;
      }
      escaped = !escaped && next === '\\';
    }
    // A string followed by a colon is a member name.
    return stream.match(/^\s*:/, false) ? 'propertyName' : 'string';
  }
  if (stream.match(/^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?/)) {
    return 'number';
  }
  if (stream.match(/^(?:true|false)\b/)) {
    return 'bool';
  }
  if (stream.match(/^null\b/)) {
    return 'null';
  }
  if (stream.match(/^[{}[\]]/)) {
    return 'bracket';
  }
  if (stream.match(/^[:,]/)) {
    return 'punctuation';
  }
  stream.next();
  return 'invalid';
}

export const jsonStreamLanguage = StreamLanguage.define<JsonTokenState>({
  name: 'json',
  startState: () => ({ inBlockComment: false }),
  copyState: (state) => ({ inBlockComment: state.inBlockComment }),
  token: readJsonToken,
  languageData: {
    commentTokens: { line: '//', block: { open: '/*', close: '*/' } },
    closeBrackets: { brackets: ['[', '{', '"'] },
  },
});
