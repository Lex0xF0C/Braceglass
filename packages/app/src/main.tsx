import { resolveLocale } from '@braceglass/core';
import { render } from 'preact';
import { App } from './App';
import { registerOfflineSupport } from './registerOffline';
import './styles.css';

// Thin entry point: mount the app only. Feature code lives in its own modules.
const root = document.getElementById('app');
if (root) {
  render(<App initialLocale={resolveLocale(navigator.languages)} />, root);
}
registerOfflineSupport();
