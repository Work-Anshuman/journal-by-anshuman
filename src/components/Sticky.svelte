<script>
  import { onMount } from 'svelte';
  import { listen, emitTo } from '@tauri-apps/api/event';
  import Icon from './Icon.svelte';
  import { app, applyTheme, analyzeHtml } from '../lib/store.svelte.js';
  import { api, win, VIEW, LABEL, errMsg } from '../lib/api.js';
  import { createEditor } from '../lib/editor.js';
  import { debounce } from '../lib/util.js';

  let note = $state(null);
  let error = $state('');
  let pinned = $state(true);
  let mountEl = $state();
  let editor = null;

  const save = debounce(async () => {
    if (!note) return;
    try {
      const snap = $state.snapshot(note);
      await api.saveNote(snap);
    } catch (e) {
      error = errMsg(e);
    }
  }, 400);

  function changed(patch) {
    Object.assign(note, patch, { updatedAt: Date.now() });
    save();
  }

  function openInMain(id = note?.id) {
    if (!id) return;
    emitTo('main', 'open-note', { id }).catch(() => {});
    api.showMain();
  }

  function mountEditor() {
    editor?.destroy();
    editor = createEditor({
      element: mountEl,
      content: note.html || '',
      editable: !note.trashedAt,
      spellcheck: app.config.spellcheck !== false,
      placeholder: 'Write something…',
      onUpdate: (ed) => {
        const html = ed.getHTML();
        changed({ html, ...analyzeHtml(html) });
      },
      getNote: () => null,
      findByTitle: () => null,
      searchNotes: () => [],
      createNote: () => null,
      openLink: (attrs) => {
        if (attrs.id) openInMain(attrs.id);
        return attrs.id;
      },
      promptMath: async (latex) => window.prompt('LaTeX formula', latex || ''),
      toast: (m) => (error = m),
    });
  }

  onMount(() => {
    const uns = [];
    (async () => {
      try {
        app.config = await api.getConfig();
        await applyTheme(false);
        note = await api.getNote(VIEW.id);
        mountEditor();
        win.setTitle(note.title || 'Sticky note');
      } catch (e) {
        error = errMsg(e);
      }
    })();
    listen('note-saved', (e) => {
      const { note: n, source } = e.payload;
      if (source === LABEL || !note || n.id !== note.id) return;
      const focused = mountEl?.contains(document.activeElement);
      note = n;
      if (!focused) mountEditor();
    }).then((u) => uns.push(u));
    listen('notes-deleted', (e) => {
      if (note && e.payload.ids.includes(note.id)) win.close();
    }).then((u) => uns.push(u));
    listen('config-changed', (e) => {
      app.config = e.payload;
      applyTheme(false);
    }).then((u) => uns.push(u));
    const flush = () => save.flush?.();
    window.addEventListener('blur', flush);
    return () => {
      window.removeEventListener('blur', flush);
      uns.forEach((u) => u());
      editor?.destroy();
    };
  });

  async function togglePin() {
    pinned = !pinned;
    await win.setAlwaysOnTop(pinned).catch(() => {});
  }

  async function close() {
    await save.flush?.();
    win.close();
  }
</script>

<div class="mini sticky" data-color={note?.color || 'sand'}>
  <div class="mini-bar" data-tauri-drag-region>
    <span class="spacer" data-tauri-drag-region></span>
    <button class="icon-btn small" title="Open in Journal" onclick={() => openInMain()}><Icon name="popout" size={14} /></button>
    <button class="icon-btn small" class:active={pinned} title={pinned ? 'Keep on top: on' : 'Keep on top: off'} onclick={togglePin}><Icon name="pin" size={14} /></button>
    <div class="wc">
      <button class="close" title="Close sticky note" onclick={close}><Icon name="close" size={14} /></button>
    </div>
  </div>
  {#if note}
    <input
      class="sticky-title"
      value={note.title}
      placeholder="Title"
      maxlength="200"
      oninput={(e) => {
        changed({ title: e.currentTarget.value });
        win.setTitle(e.currentTarget.value || 'Sticky note');
      }}
    />
  {/if}
  <div class="ed-scroll" style="flex:1;overflow:auto">
    <div class="prose" bind:this={mountEl}></div>
  </div>
  {#if error}<div class="mini-foot" style="color:var(--danger, #c42b1c)">{error}</div>{/if}
</div>
