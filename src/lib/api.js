// Thin wrappers around the Rust commands. All crypto and file access happens in Rust.
import { invoke } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';

export const win = getCurrentWindow();
export const LABEL = win.label;
export const VIEW = window.__JBA_VIEW || { kind: 'main' };

export const ATT_PREFIX = 'http://att.localhost/';

export const api = {
  appInfo: () => invoke('app_info'),
  createVault: (password) => invoke('create_vault', { password }),
  unlockPassword: (password) => invoke('unlock_password', { password }),
  unlockRecovery: (recovery, newPassword) => invoke('unlock_recovery', { recovery, newPassword }),
  helloAvailable: () => invoke('hello_available'),
  unlockHello: () => invoke('unlock_hello'),
  helloEnable: (password) => invoke('hello_enable', { password }),
  helloDisable: () => invoke('hello_disable'),
  changePassword: (oldPassword, newPassword) => invoke('change_password', { oldPassword, newPassword }),
  newRecoveryKey: (password) => invoke('new_recovery_key', { password }),
  lock: () => invoke('lock'),
  touch: () => invoke('touch'),
  getConfig: () => invoke('get_config'),
  setConfig: (patch) => invoke('set_config', { patch }),
  setWindowTheme: (dark) => invoke('set_window_theme', { dark }),
  getAutostart: () => invoke('get_autostart'),
  setAutostart: (enabled) => invoke('set_autostart', { enabled }),
  showMain: () => invoke('show_main'),
  openCapture: () => invoke('open_capture'),
  openSticky: (id, title) => invoke('open_sticky', { id, title }),
  quit: () => invoke('quit_app'),
  openExternal: (url) => invoke('open_external', { url }),
  revealDataDir: () => invoke('reveal_data_dir'),
  listNotes: () => invoke('list_notes'),
  getNote: (id) => invoke('get_note', { id }),
  saveNote: (note) => invoke('save_note', { note, source: LABEL }),
  saveNotes: (notes) => invoke('save_notes', { notes, source: LABEL }),
  deleteNotes: (ids) => invoke('delete_notes', { ids, source: LABEL }),
  exportAttachment: (id) => invoke('export_attachment', { id }),
  gcAttachments: (keep) => invoke('gc_attachments', { keep }),
  captureNote: (title, text) => invoke('capture_note', { title, text }),
  drainInbox: () => invoke('drain_inbox'),
  importPick: (mode) => invoke('import_pick', { mode }),
  importAttachment: (rel) => invoke('import_attachment', { rel }),
  importEnd: () => invoke('import_end'),
  exportToFolder: (folderName, files, attachments) => invoke('export_to_folder', { folderName, files, attachments }),
  exportFile: (name, content, ext) => invoke('export_file', { name, content, ext }),
  backupCreate: () => invoke('backup_create'),
  backupRestore: () => invoke('backup_restore'),
};

/** Encrypts and stores a file; returns { id, name, mime, size }. */
export async function saveAttachment(file) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  return invoke('save_attachment', bytes, {
    headers: {
      'x-name': encodeURIComponent(file.name || 'file'),
      'x-mime': encodeURIComponent(file.type || ''),
    },
  });
}

export function attUrl(id) {
  return ATT_PREFIX + id;
}

export function attIdFromUrl(url) {
  if (!url || !url.startsWith(ATT_PREFIX)) return null;
  const id = url.slice(ATT_PREFIX.length).split(/[?#]/)[0];
  return /^[A-Za-z0-9-]{1,64}$/.test(id) ? id : null;
}

/** Human-readable message for an error coming from Rust. */
export function errMsg(e) {
  const s = typeof e === 'string' ? e : e?.message || String(e);
  if (s === 'WRONG_PASSWORD') return 'Wrong password. Try again.';
  if (s === 'LOCKED') return 'Journal is locked.';
  return s;
}
