import './app.css';
import 'katex/dist/katex.min.css';
import { mount } from 'svelte';
import { VIEW } from './lib/api.js';
import App from './App.svelte';
import Capture from './components/Capture.svelte';
import Sticky from './components/Sticky.svelte';

const Root = VIEW.kind === 'capture' ? Capture : VIEW.kind === 'sticky' ? Sticky : App;
mount(Root, { target: document.getElementById('app') });

// Only show the browser context menu (spelling suggestions, cut/copy/paste) in text fields.
document.addEventListener('contextmenu', (e) => {
  if (!e.target.closest('input, textarea, [contenteditable="true"]')) e.preventDefault();
});

// Disable browser-level shortcuts that make no sense in a desktop app.
document.addEventListener(
  'keydown',
  (e) => {
    const k = e.key.toLowerCase();
    if (k === 'f5' || k === 'f7' || (e.ctrlKey && (k === 'r' || k === 'j' || k === 'h' && !e.shiftKey || k === 'o' || k === 'g')) || (e.ctrlKey && e.shiftKey && (k === 'i' || k === 'r' || k === 'c' && !e.target.closest('[contenteditable="true"]')))) {
      e.preventDefault();
    }
  },
  true,
);
// Prevent dropped files from navigating the window away.
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', (e) => e.preventDefault());
