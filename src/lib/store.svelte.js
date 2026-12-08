// Global app state for the main window.
import { listen } from '@tauri-apps/api/event';
import { api, LABEL, errMsg, attIdFromUrl } from './api.js';
import { uid, htmlToText, parseHtml, isoDate, longDate, displayTitle, debounce } from './util.js';
import { seedNotes } from './seed.js';

const TRASH_DAYS = 30;

export const app = $state({
  phase: 'loading', // loading | setup | locked | ready
  info: {},
  config: {},
  dark: false,
  mica: false,
  helloAvailable: false,
  notes: {},
  selectedId: null,
  view: 'all', // all | tasks | graph | archive | trash | templates | reminders | tag:<name>
  query: '',
  gridOpen: false,
  palette: null, // null | { mode: 'search' | 'commands' | 'move', ... }
  settings: null, // null | tab id
  toasts: [],
  menu: null, // context menu { x, y, items }
  dialog: null,
  focusMode: false,
  focusTitle: null,
  revs: {}, // per-note counter, bumped when a note changes outside the open editor
  focusListSearch: false,
  importing: null, // progress message while an import runs
});

// ---------------------------------------------------------------------------
// Theme

const media = window.matchMedia('(prefers-color-scheme: dark)');

export async function applyTheme(isMain = true) {
  const c = app.config;
  const dark = c.theme === 'dark' || (c.theme !== 'light' && media.matches);
  app.dark = dark;
  const root = document.documentElement;
  root.dataset.theme = dark ? 'dark' : 'light';
  root.dataset.accent = c.accent || 'violet';
  root.dataset.font = c.font || 'sans';
  root.dataset.width = c.editorWidth || 'normal';
  root.style.setProperty('--editor-font-size', `${c.fontSize || 16}px`);
  if (isMain) {
    try {
      app.mica = await api.setWindowTheme(dark);
    } catch {
      app.mica = false;
    }
    root.dataset.mica = app.mica ? 'on' : 'off';
  }
}

media.addEventListener('change', () => applyTheme(LABEL === 'main'));

export async function setConfig(patch) {
  try {
    app.config = await api.setConfig(patch);
    await applyTheme(LABEL === 'main');
    return true;
  } catch (e) {
    toast(errMsg(e), 'error');
    return false;
  }
}

// ---------------------------------------------------------------------------
// Toasts & dialogs

let toastSeq = 0;
export function toast(message, kind = 'info', action = null, ms = 4200) {
  const id = ++toastSeq;
  app.toasts.push({ id, message, kind, action });
  setTimeout(() => dismissToast(id), action ? ms + 2500 : ms);
}
export function dismissToast(id) {
  const i = app.toasts.findIndex((t) => t.id === id);
  if (i >= 0) app.toasts.splice(i, 1);
}

/** Opens a modal dialog. Returns a promise with the result (true/false or input text). */
export function dialog(opts) {
  return new Promise((resolve) => {
    app.dialog = { ...opts, resolve: (v) => { app.dialog = null; resolve(v); } };
  });
}
export const confirmDialog = (title, message, confirmLabel = 'OK', danger = false) =>
  dialog({ kind: 'confirm', title, message, confirmLabel, danger });
export const promptDialog = (title, message, value = '', confirmLabel = 'OK', placeholder = '') =>
  dialog({ kind: 'prompt', title, message, value, confirmLabel, placeholder });

export function openMenu(event, items) {
  event.preventDefault();
  event.stopPropagation();
  app.menu = { x: event.clientX, y: event.clientY, items };
}

// ---------------------------------------------------------------------------
// Notes model

export function makeNote(p = {}) {
  const now = Date.now();
  return {
    id: uid(),
    title: '',
    html: '',
    text: '',
    parentId: null,
    icon: '',
    tags: [],
    color: '',
    pinned: false,
    archived: false,
    trashedAt: null,
    createdAt: now,
    updatedAt: now,
    isTemplate: false,
    daily: null,
    reminder: null,
    reminderDone: false,
    links: [],
    tasks: [],
    atts: [],
    ...p,
  };
}

/** Fills missing fields of notes written by older versions or other windows. */
function normalize(n) {
  return makeNote({ ...n, id: n.id });
}

/** Derives plain text, links, tasks and attachment ids from note HTML. */
export function analyzeHtml(html) {
  const doc = parseHtml(html);
  const links = new Set();
  doc.querySelectorAll('a[data-type="wikilink"][data-id]').forEach((a) => {
    const id = a.getAttribute('data-id');
    if (id) links.add(id);
  });
  const tasks = [];
  doc.querySelectorAll('li[data-type="taskItem"]').forEach((li, i) => {
    const content = li.querySelector(':scope > div');
    const first = content?.firstElementChild;
    tasks.push({
      i,
      text: (first?.textContent || content?.textContent || '').trim(),
      checked: li.getAttribute('data-checked') === 'true',
      due: li.getAttribute('data-due') || null,
    });
  });
  const atts = new Set();
  doc.querySelectorAll('img[src], a[href]').forEach((el) => {
    const id = attIdFromUrl(el.getAttribute('src') || el.getAttribute('href'));
    if (id) atts.add(id);
  });
  return { text: htmlToText(html), links: [...links], tasks, atts: [...atts] };
}

const pending = new Map(); // id -> timer

function persistNow(id) {
  const t = pending.get(id);
  if (t) clearTimeout(t);
  pending.delete(id);
  const n = app.notes[id];
  if (!n) return Promise.resolve();
  return api.saveNote($state.snapshot(n)).catch((e) => {
    if (errMsg(e) !== 'Journal is locked.') toast(`Could not save “${displayTitle(n)}”: ${errMsg(e)}`, 'error');
  });
}

export function queueSave(id, delay = 450) {
  const t = pending.get(id);
  if (t) clearTimeout(t);
  pending.set(id, setTimeout(() => persistNow(id), delay));
}

export async function flushSaves() {
  await Promise.all([...pending.keys()].map((id) => persistNow(id)));
}

export function updateNote(id, patch, { touch = true, delay = 450 } = {}) {
  const n = app.notes[id];
  if (!n) return;
  Object.assign(n, patch);
  if (touch) n.updatedAt = Date.now();
  queueSave(id, delay);
}

export function setNoteHtml(id, html) {
  const a = analyzeHtml(html);
  updateNote(id, { html, ...a });
}

export async function saveMany(notes) {
  for (let i = 0; i < notes.length; i += 200) {
    await api.saveNotes(notes.slice(i, i + 200).map((n) => $state.snapshot(n)));
  }
}

// ---------------------------------------------------------------------------
// Tree helpers

export function childrenOf(id) {
  return Object.values(app.notes)
    .filter((n) => n.parentId === id && !n.trashedAt && !n.isTemplate)
    .sort((a, b) => (a.order ?? a.createdAt) - (b.order ?? b.createdAt));
}

export function descendantsOf(id) {
  const out = [];
  const stack = [id];
  const all = Object.values(app.notes);
  while (stack.length) {
    const cur = stack.pop();
    for (const n of all) {
      if (n.parentId === cur && !out.includes(n)) {
        out.push(n);
        stack.push(n.id);
      }
    }
  }
  return out;
}

export function ancestorsOf(id) {
  const out = [];
  let n = app.notes[id];
  const seen = new Set();
  while (n && n.parentId && !seen.has(n.parentId)) {
    seen.add(n.parentId);
    n = app.notes[n.parentId];
    if (n) out.unshift(n);
  }
  return out;
}

export function backlinksOf(id) {
  return Object.values(app.notes).filter((n) => n.id !== id && !n.trashedAt && n.links?.includes(id));
}

export function findByTitle(title) {
  const t = title.trim().toLowerCase();
  return Object.values(app.notes).find((n) => !n.trashedAt && n.title.trim().toLowerCase() === t);
}

export function allTags() {
  const m = new Map();
  for (const n of Object.values(app.notes)) {
    if (n.trashedAt) continue;
    for (const t of n.tags || []) m.set(t, (m.get(t) || 0) + 1);
  }
  return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0]));
}

// ---------------------------------------------------------------------------
// Navigation

const history = { back: [], fwd: [] };

export function selectNote(id, { push = true } = {}) {
  if (id && !app.notes[id]) return;
  if (push && app.selectedId && app.selectedId !== id) {
    history.back.push(app.selectedId);
    history.fwd.length = 0;
  }
  app.selectedId = id;
  if (id) {
    const n = app.notes[id];
    if (app.view === 'tasks' || app.view === 'graph') app.view = n.trashedAt ? 'trash' : n.archived ? 'archive' : n.isTemplate ? 'templates' : 'all';
    if (n.trashedAt && app.view !== 'trash') app.view = 'trash';
    app.gridOpen = true;
  }
}

export function goBack() {
  const id = history.back.pop();
  if (id && app.notes[id]) {
    history.fwd.push(app.selectedId);
    selectNote(id, { push: false });
  }
}
export function goForward() {
  const id = history.fwd.pop();
  if (id && app.notes[id]) {
    history.back.push(app.selectedId);
    selectNote(id, { push: false });
  }
}

export function setView(v) {
  app.view = v;
  app.gridOpen = false;
  if (v === 'tasks' || v === 'graph') return;
  const sel = app.notes[app.selectedId];
  if (sel && !matchesView(sel, v)) app.selectedId = null;
}

export function matchesView(n, v) {
  if (v === 'trash') return !!n.trashedAt;
  if (n.trashedAt) return false;
  if (v === 'archive') return n.archived;
  if (v === 'templates') return n.isTemplate;
  if (n.isTemplate) return false;
  if (v === 'reminders') return !!n.reminder && !n.archived;
  if (v.startsWith('tag:')) return (n.tags || []).includes(v.slice(4));
  return !n.archived;
}

// ---------------------------------------------------------------------------
// Actions

function applyTemplateVars(html, title) {
  const now = new Date();
  return html
    .replaceAll('{{date}}', longDate(now))
    .replaceAll('{{isodate}}', isoDate(now))
    .replaceAll('{{time}}', now.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }))
    .replaceAll('{{title}}', title || '');
}

export function createNote(props = {}, { select = true } = {}) {
  const n = makeNote(props);
  if (n.html) Object.assign(n, analyzeHtml(n.html));
  app.notes[n.id] = n;
  persistNow(n.id);
  if (select) {
    if (app.view === 'trash' || app.view === 'archive' || (app.view === 'templates' && !n.isTemplate)) app.view = 'all';
    if (app.view.startsWith('tag:') && !n.tags.includes(app.view.slice(4))) n.tags.push(app.view.slice(4));
    selectNote(n.id);
    app.focusTitle = n.id;
  }
  return n;
}

export function newNote(parentId = null) {
  const props = { parentId };
  if (app.view === 'templates') props.isTemplate = true;
  return createNote(props);
}

export function newFromTemplate(tplId, parentId = null) {
  const t = app.notes[tplId];
  if (!t) return;
  const title = t.title.replace(/\s*template$/i, '');
  return createNote({
    title: t.title.includes('{{') ? applyTemplateVars(t.title, '') : '',
    html: applyTemplateVars(t.html, title),
    icon: t.icon,
    color: t.color,
    tags: [...(t.tags || [])],
    parentId,
  });
}

export function openDaily(date = new Date()) {
  const key = isoDate(date);
  const existing = Object.values(app.notes).find((n) => n.daily === key && !n.trashedAt);
  if (existing) {
    if (app.view !== 'all') app.view = 'all';
    selectNote(existing.id);
    return existing;
  }
  let parent = Object.values(app.notes).find((n) => n.dailyRoot && !n.trashedAt);
  if (!parent) {
    parent = createNote({ title: 'Daily notes', icon: '📅', dailyRoot: true, html: '<p>Your daily notes live here. Press <strong>Ctrl+D</strong> to open today’s note.</p>' }, { select: false });
  }
  const tpl = Object.values(app.notes).find((n) => n.isTemplate && !n.trashedAt && /daily/i.test(n.title));
  const html = tpl ? applyTemplateVars(tpl.html, longDate(date)) : '<p></p>';
  if (app.view !== 'all') app.view = 'all';
  return createNote({ title: longDate(date), daily: key, parentId: parent.id, icon: '☀️', html });
}

export async function trashNotes(ids) {
  const now = Date.now();
  const all = new Set(ids);
  for (const id of ids) for (const d of descendantsOf(id)) all.add(d.id);
  for (const id of all) {
    const n = app.notes[id];
    if (n && !n.trashedAt) {
      n.trashedAt = now;
      n.pinned = false;
      persistNow(id);
    }
  }
  if (all.has(app.selectedId) && app.view !== 'trash') app.selectedId = null;
  const n = all.size;
  toast(n === 1 ? 'Moved to trash' : `${n} notes moved to trash`, 'info', { label: 'Undo', run: () => restoreNotes([...all]) });
}

export function restoreNotes(ids) {
  for (const id of ids) {
    const n = app.notes[id];
    if (!n) continue;
    n.trashedAt = null;
    if (n.parentId && (!app.notes[n.parentId] || (app.notes[n.parentId].trashedAt && !ids.includes(n.parentId)))) n.parentId = null;
    persistNow(id);
  }
}

export async function deleteForever(ids, ask = true) {
  if (ask) {
    const ok = await confirmDialog(
      ids.length === 1 ? 'Delete this note forever?' : `Delete ${ids.length} notes forever?`,
      'This cannot be undone.',
      'Delete forever',
      true,
    );
    if (!ok) return false;
  }
  try {
    await api.deleteNotes(ids);
  } catch (e) {
    toast(errMsg(e), 'error');
    return false;
  }
  for (const id of ids) delete app.notes[id];
  if (ids.includes(app.selectedId)) app.selectedId = null;
  return true;
}

export async function emptyTrash() {
  const ids = Object.values(app.notes).filter((n) => n.trashedAt).map((n) => n.id);
  if (!ids.length) return;
  if (await deleteForever(ids)) {
    gcAttachments();
    toast('Trash emptied');
  }
}

export function togglePin(id) {
  const n = app.notes[id];
  if (n) updateNote(id, { pinned: !n.pinned }, { touch: false, delay: 0 });
}

export function toggleArchive(id) {
  const n = app.notes[id];
  if (!n) return;
  updateNote(id, { archived: !n.archived, pinned: false }, { touch: false, delay: 0 });
  toast(n.archived ? 'Archived' : 'Moved out of archive', 'info', { label: 'Undo', run: () => toggleArchive(id) });
  if (n.archived && app.view !== 'archive' && app.selectedId === id) app.selectedId = null;
}

export function duplicateNote(id) {
  const n = app.notes[id];
  if (!n) return;
  const copy = $state.snapshot(n);
  delete copy.id;
  return createNote({ ...copy, title: `${n.title || 'Untitled'} (copy)`, createdAt: Date.now(), updatedAt: Date.now(), pinned: false, daily: null, dailyRoot: false });
}

export function moveNote(id, parentId) {
  if (id === parentId) return false;
  if (parentId && descendantsOf(id).some((d) => d.id === parentId)) {
    toast('A page cannot be moved inside its own sub-page.', 'error');
    return false;
  }
  updateNote(id, { parentId: parentId || null, order: Date.now() }, { touch: false, delay: 0 });
  return true;
}

export function toggleTask(noteId, index) {
  const n = app.notes[noteId];
  if (!n) return;
  const doc = parseHtml(n.html);
  const li = doc.querySelectorAll('li[data-type="taskItem"]')[index];
  if (!li) return;
  const checked = li.getAttribute('data-checked') !== 'true';
  li.setAttribute('data-checked', String(checked));
  const box = li.querySelector('input[type="checkbox"]');
  if (box) checked ? box.setAttribute('checked', 'checked') : box.removeAttribute('checked');
  setNoteHtml(noteId, doc.body.innerHTML);
  bumpRev(noteId);
}

export function bumpRev(id) {
  app.revs[id] = (app.revs[id] || 0) + 1;
}

export function setReminder(id, ts) {
  updateNote(id, { reminder: ts, reminderDone: false }, { touch: false, delay: 0 });
}

// ---------------------------------------------------------------------------
// Vault lifecycle

export async function lockNow() {
  await flushSaves();
  sessionStorage.setItem('jba-manual-lock', '1');
  await api.lock();
}

async function drainInbox() {
  let items = [];
  try {
    items = await api.drainInbox();
  } catch {
    return;
  }
  if (!items.length) return;
  for (const it of items) {
    const text = String(it.text || '');
    const title = String(it.title || '').trim() || text.split('\n')[0].slice(0, 80);
    const html = text
      .split('\n')
      .map((l) => `<p>${l.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}</p>`)
      .join('');
    createNote({ title, html, tags: ['quick note'], createdAt: it.created || Date.now(), updatedAt: it.created || Date.now() }, { select: false });
  }
  toast(items.length === 1 ? 'Quick note added' : `${items.length} quick notes added`, 'success', {
    label: 'Show',
    run: () => setView('tag:quick note'),
  });
}

export function gcAttachments() {
  const keep = new Set();
  for (const n of Object.values(app.notes)) for (const a of n.atts || []) keep.add(a);
  api.gcAttachments([...keep]).catch(() => {});
}

export async function loadVault() {
  const res = await api.listNotes();
  const notes = {};
  for (const n of res.notes) notes[n.id] = normalize(n);
  app.notes = notes;
  if (res.broken) toast(`${res.broken} note file(s) could not be read and were skipped.`, 'error');

  // Purge trash older than 30 days.
  const cutoff = Date.now() - TRASH_DAYS * 86_400_000;
  const old = Object.values(app.notes).filter((n) => n.trashedAt && n.trashedAt < cutoff).map((n) => n.id);
  if (old.length) await deleteForever(old, false);

  if (!app.config.onboardingDone) {
    if (Object.keys(app.notes).length === 0) {
      const seeded = seedNotes(makeNote, analyzeHtml);
      for (const n of seeded) app.notes[n.id] = n;
      await saveMany(seeded);
      app.selectedId = seeded[0].id;
    }
    setConfig({ onboardingDone: true });
  }
  app.phase = 'ready';
  await drainInbox();
  setTimeout(gcAttachments, 4000);
}

export async function initMain() {
  const [info, config] = await Promise.all([api.appInfo(), api.getConfig()]);
  app.info = info;
  app.config = config;
  await applyTheme(true);
  api.helloAvailable().then((v) => (app.helloAvailable = v)).catch(() => {});

  await listen('vault-locked', () => {
    // Reloading wipes all decrypted data from the page's memory.
    location.reload();
  });
  await listen('note-saved', (e) => {
    const { note, source } = e.payload;
    if (source === LABEL || app.phase !== 'ready') return;
    app.notes[note.id] = normalize(note);
    bumpRev(note.id);
  });
  await listen('notes-deleted', (e) => {
    if (e.payload.source === LABEL) return;
    for (const id of e.payload.ids) delete app.notes[id];
  });
  await listen('inbox-updated', () => app.phase === 'ready' && drainInbox());
  await listen('reminder-fired', (e) => {
    const n = app.notes[e.payload.id];
    if (!n) return;
    updateNote(n.id, { reminderDone: true }, { touch: false, delay: 0 });
    toast(`Reminder: ${displayTitle(n)}`, 'info', { label: 'Open', run: () => selectNote(n.id) }, 9000);
  });
  await listen('config-changed', (e) => {
    app.config = e.payload;
    applyTheme(true);
  });
  await listen('open-note', (e) => {
    if (app.phase === 'ready' && app.notes[e.payload.id]) selectNote(e.payload.id);
  });

  if (!info.vaultExists) app.phase = 'setup';
  else if (info.unlocked) await loadVault();
  else app.phase = 'locked';
}

// Keep the Rust idle timer informed while the user is active.
let lastTouch = 0;
export function activity() {
  const now = Date.now();
  if (now - lastTouch > 15_000 && app.phase === 'ready') {
    lastTouch = now;
    api.touch().catch(() => {});
  }
}

export const saveOnBlur = debounce(() => flushSaves(), 50);
