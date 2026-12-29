import js from '@eslint/js';
import tseslint from 'typescript-eslint';

const DOM_FREE =
  'packages/core and packages/viz must remain DOM-free and browser-free (AGENTS.md §3).';
const NO_NETWORK = 'packages/core and packages/viz must not perform network I/O (AGENTS.md §4.2).';

export default tseslint.config(
  {
    ignores: ['dist/**', 'node_modules/**', 'playwright-report/**', 'test-results/**'],
  },
  js.configs.recommended,
  ...tseslint.configs.strict,
  {
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      'no-eval': 'error',
      'no-implied-eval': 'error',
      'no-new-func': 'error',
    },
  },
  {
    files: ['scripts/**/*.mjs'],
    languageOptions: {
      globals: {
        Buffer: 'readonly',
        TextDecoder: 'readonly',
        TextEncoder: 'readonly',
        URL: 'readonly',
        console: 'readonly',
        process: 'readonly',
      },
    },
  },
  {
    files: ['packages/core/**/*.ts', 'packages/viz/**/*.ts'],
    rules: {
      'no-restricted-globals': [
        'error',
        ...[
          'window',
          'document',
          'navigator',
          'location',
          'history',
          'localStorage',
          'sessionStorage',
          'indexedDB',
          'caches',
          'DOMParser',
          'HTMLElement',
          'Element',
          'Node',
          'Event',
          'CustomEvent',
          'alert',
          'confirm',
          'prompt',
        ].map((name) => ({ name, message: DOM_FREE })),
        ...['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource'].map((name) => ({
          name,
          message: NO_NETWORK,
        })),
      ],
    },
  },
);
