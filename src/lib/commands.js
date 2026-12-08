// Commands available from the Ctrl+K palette.
import {
  app, newNote, openDaily, setView, lockNow, setConfig, newFromTemplate, togglePin, toggleArchive, trashNotes, toast,
} from './store.svelte.js';
import { api, errMsg } from './api.js';
import { importNotes, exportNotes, printNote } from './transfer.js';
import { openSticky } from './menus.js';
import { displayTitle } from './util.js';

export async function backupNow() {
  try {
    const p = await api.backupCreate();
    if (p) toast(`Encrypted backup saved: ${p}`, 'success', null, 7000);
  } catch (e) {
    toast(errMsg(e), 'error');
  }
}

export function exportAll(format = 'md') {
  const notes = Object.values(app.notes).filter((n) => !n.trashedAt);
  if (!notes.length) return toast('There are no notes to export.');
  exportNotes(notes, format, `Journal export ${new Date().toISOString().slice(0, 10)}`);
}

export function runImport(mode) {
  const t = Date.now();
  app.importing = 'Choose what to import…';
  importNotes(mode, (msg) => (app.importing = msg)).finally(() => {
    app.importing = null;
    if (Date.now() - t > 400) setView('all');
  });
}

export function commands() {
  const cur = app.notes[app.selectedId];
  const list = [
    { title: 'New note', ic: 'plus', hint: 'Ctrl N', run: () => newNote() },
    { title: 'Today’s daily note', ic: 'today', hint: 'Ctrl D', keys: 'journal diary', run: () => openDaily() },
    { title: 'Quick note window', ic: 'sparkle', hint: 'Ctrl Alt J', keys: 'capture', run: () => api.openCapture() },
    ...Object.values(app.notes)
      .filter((n) => n.isTemplate && !n.trashedAt)
      .map((t) => ({ title: `New from template: ${displayTitle(t)}`, ic: 'template', run: () => newFromTemplate(t.id) })),
    { title: 'Go to All notes', ic: 'notes', run: () => setView('all') },
    { title: 'Go to Tasks', ic: 'tasks', hint: 'Ctrl Shift T', keys: 'todo', run: () => setView('tasks') },
    { title: 'Go to Graph', ic: 'graph', hint: 'Ctrl Shift G', run: () => setView('graph') },
    { title: 'Go to Reminders', ic: 'bell', run: () => setView('reminders') },
    { title: 'Go to Templates', ic: 'template', run: () => setView('templates') },
    { title: 'Go to Archive', ic: 'archive', run: () => setView('archive') },
    { title: 'Go to Trash', ic: 'trash', run: () => setView('trash') },
    { title: app.config.listView === 'grid' ? 'Show notes as a list' : 'Show notes as cards', ic: 'grid', keys: 'view keep', run: () => setConfig({ listView: app.config.listView === 'grid' ? 'list' : 'grid' }) },
    { title: 'Toggle sidebar', ic: 'sidebar', hint: 'Ctrl \\', run: () => setConfig({ sidebarCollapsed: !app.config.sidebarCollapsed }) },
    { title: 'Focus mode', ic: 'focus', hint: 'F11', keys: 'zen distraction', run: () => (app.focusMode = !app.focusMode) },
    { title: app.dark ? 'Switch to light theme' : 'Switch to dark theme', ic: app.dark ? 'sun' : 'moon', keys: 'theme mode', run: () => setConfig({ theme: app.dark ? 'light' : 'dark' }) },
    { title: 'Lock now', ic: 'lock', hint: 'Ctrl L', run: () => lockNow() },
    { title: 'Settings', ic: 'settings', hint: 'Ctrl ,', keys: 'preferences options', run: () => (app.settings = 'general') },
    { title: 'Import Markdown / Obsidian / Joplin folder', ic: 'upload', run: () => runImport('folder') },
    { title: 'Import Markdown or text files', ic: 'upload', run: () => runImport('files') },
    { title: 'Import Google Keep (Takeout folder)', ic: 'upload', run: () => runImport('keep') },
    { title: 'Export all notes as Markdown', ic: 'download', run: () => exportAll('md') },
    { title: 'Export all notes as HTML', ic: 'download', run: () => exportAll('html') },
    { title: 'Create encrypted backup', ic: 'shield', keys: 'save copy', run: backupNow },
  ];
  if (cur && !cur.trashedAt) {
    list.push(
      { title: `${cur.pinned ? 'Unpin' : 'Pin'} “${displayTitle(cur)}”`, ic: 'pin', run: () => togglePin(cur.id) },
      { title: `Open “${displayTitle(cur)}” as sticky note`, ic: 'sticky', run: () => openSticky(cur) },
      { title: `Move “${displayTitle(cur)}” to…`, ic: 'move', run: () => setTimeout(() => (app.palette = { mode: 'move', noteId: cur.id })) },
      { title: `Print / PDF “${displayTitle(cur)}”`, ic: 'print', hint: 'Ctrl P', run: () => printNote(cur) },
      { title: `${cur.archived ? 'Unarchive' : 'Archive'} “${displayTitle(cur)}”`, ic: 'archive', run: () => toggleArchive(cur.id) },
      { title: `Move “${displayTitle(cur)}” to trash`, ic: 'trash', run: () => trashNotes([cur.id]) },
    );
  }
  list.push({ title: 'Quit Journal', ic: 'close', keys: 'exit close', run: () => api.quit() });
  return list;
}
