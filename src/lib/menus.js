import {
  app, openMenu, selectNote, togglePin, toggleArchive, duplicateNote, trashNotes, restoreNotes, deleteForever,
  newNote, updateNote, newFromTemplate, descendantsOf, toast,
} from './store.svelte.js';
import { api, errMsg } from './api.js';
import { exportNotes, printNote } from './transfer.js';
import { displayTitle } from './util.js';

export async function openSticky(note) {
  try {
    await api.openSticky(note.id, displayTitle(note));
  } catch (e) {
    toast(errMsg(e), 'error');
  }
}

export function exportMenu(e, note) {
  const withKids = () => [note, ...descendantsOf(note.id).filter((n) => !n.trashedAt)];
  openMenu(e, [
    { label: 'Markdown (.md)', icon: 'download', run: () => exportNotes(withKids(), 'md', displayTitle(note)) },
    { label: 'Web page (.html)', icon: 'download', run: () => exportNotes(withKids(), 'html', displayTitle(note)) },
    { label: 'PDF / Print…', icon: 'print', hint: 'Ctrl+P', run: () => printNote(note) },
  ]);
}

export function noteMenu(e, note) {
  if (note.trashedAt) {
    openMenu(e, [
      { label: 'Restore', icon: 'undo', run: () => restoreNotes([note.id]) },
      { sep: true },
      { label: 'Delete forever', icon: 'trash', danger: true, run: () => deleteForever([note.id]) },
    ]);
    return;
  }
  const items = [
    { label: 'Open', icon: 'page', run: () => selectNote(note.id) },
    { label: 'Open as sticky note', icon: 'sticky', run: () => openSticky(note) },
    { sep: true },
    { label: note.pinned ? 'Unpin' : 'Pin to top', icon: note.pinned ? 'pinFill' : 'pin', run: () => togglePin(note.id) },
  ];
  if (!note.isTemplate) {
    items.push(
      { label: 'Add a page inside', icon: 'subpage', run: () => { updateNote(note.id, { expanded: true }, { touch: false }); newNote(note.id); } },
      { label: 'Move to…', icon: 'move', run: () => (app.palette = { mode: 'move', noteId: note.id }) },
    );
  } else {
    items.push({ label: 'New note from template', icon: 'plus', run: () => newFromTemplate(note.id) });
  }
  items.push(
    { label: 'Duplicate', icon: 'copy', run: () => duplicateNote(note.id) },
    {
      label: note.isTemplate ? 'Turn into normal note' : 'Save as template',
      icon: 'template',
      run: () => {
        updateNote(note.id, { isTemplate: !note.isTemplate, parentId: null }, { touch: false, delay: 0 });
        toast(note.isTemplate ? 'Saved as a template' : 'Now a normal note');
      },
    },
    { label: 'Export…', icon: 'download', run: (ev) => exportMenu(ev, note), keepOpen: true },
    { sep: true },
    { label: note.archived ? 'Unarchive' : 'Archive', icon: 'archive', run: () => toggleArchive(note.id) },
    { label: 'Move to trash', icon: 'trash', danger: true, run: () => trashNotes([note.id]) },
  );
  openMenu(e, items);
}
