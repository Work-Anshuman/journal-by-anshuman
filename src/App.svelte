<script>
  import { onMount } from 'svelte';
  import TitleBar from './components/TitleBar.svelte';
  import LockScreen from './components/LockScreen.svelte';
  import Sidebar from './components/Sidebar.svelte';
  import NotesArea from './components/NotesArea.svelte';
  import TasksView from './components/TasksView.svelte';
  import GraphView from './components/GraphView.svelte';
  import Palette from './components/Palette.svelte';
  import Settings from './components/Settings.svelte';
  import ContextMenu from './components/ContextMenu.svelte';
  import Dialog from './components/Dialog.svelte';
  import Toasts from './components/Toasts.svelte';
  import Logo from './components/Logo.svelte';
  import {
    app, initMain, activity, saveOnBlur, flushSaves, newNote, openDaily, lockNow, setView, setConfig, goBack, goForward, toast,
  } from './lib/store.svelte.js';
  import { win, VIEW, errMsg } from './lib/api.js';
  import { printNote } from './lib/transfer.js';

  onMount(() => {
    initMain()
      .catch((e) => {
        app.phase = 'locked';
        toast(errMsg(e), 'error');
      })
      .finally(() => {
        if (!VIEW.hidden) win.show().then(() => win.setFocus()).catch(() => {});
      });
    const onBlur = () => saveOnBlur();
    const onUnload = () => flushSaves();
    window.addEventListener('blur', onBlur);
    window.addEventListener('beforeunload', onUnload);
    return () => {
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('beforeunload', onUnload);
    };
  });

  function onKey(e) {
    activity();
    if (app.phase !== 'ready') return;
    const k = e.key.toLowerCase();
    const ctrl = e.ctrlKey || e.metaKey;
    const modal = app.dialog || app.palette || app.settings;

    if (e.key === 'F11') {
      e.preventDefault();
      app.focusMode = !app.focusMode;
      return;
    }
    if (e.key === 'Escape') {
      if (app.menu) return (app.menu = null);
      if (modal) return;
      if (app.focusMode) return (app.focusMode = false);
      return;
    }
    if (app.dialog) return;
    if (ctrl && !e.shiftKey && !e.altKey && k === 'k') {
      e.preventDefault();
      app.palette = app.palette ? null : { mode: 'search' };
      return;
    }
    if (ctrl && e.shiftKey && k === 'p') {
      e.preventDefault();
      app.palette = { mode: 'commands' };
      return;
    }
    if (modal) return;
    if (ctrl && !e.shiftKey && !e.altKey) {
      if (k === 'n') { e.preventDefault(); newNote(); }
      else if (k === 'd') { e.preventDefault(); openDaily(); }
      else if (k === 'l') { e.preventDefault(); lockNow(); }
      else if (k === 'p') {
        e.preventDefault();
        const n = app.notes[app.selectedId];
        if (n) printNote(n);
      }
      else if (k === '\\') { e.preventDefault(); setConfig({ sidebarCollapsed: !app.config.sidebarCollapsed }); }
      else if (k === ',') { e.preventDefault(); app.settings = 'general'; }
    } else if (ctrl && e.shiftKey && !e.altKey) {
      if (k === 't') { e.preventDefault(); setView('tasks'); }
      else if (k === 'g') { e.preventDefault(); setView('graph'); }
      else if (k === 'f') { e.preventDefault(); if (app.view === 'tasks' || app.view === 'graph') setView('all'); app.focusListSearch = true; }
    } else if (e.altKey && !ctrl) {
      if (e.key === 'ArrowLeft') { e.preventDefault(); goBack(); }
      else if (e.key === 'ArrowRight') { e.preventDefault(); goForward(); }
    }
  }
</script>

<svelte:window onkeydown={onKey} onmousedown={activity} onwheel={activity} />

<div class="shell" class:focus-mode={app.focusMode}>
  {#if !app.focusMode}<TitleBar />{/if}
  {#if app.phase === 'loading'}
    <div class="center" style="flex:1"><Logo size={56} /></div>
  {:else if app.phase === 'setup' || app.phase === 'locked'}
    <LockScreen />
  {:else}
    <div class="workspace">
      {#if !app.focusMode}<Sidebar />{/if}
      <main class="content">
        {#if app.view === 'tasks'}
          <TasksView />
        {:else if app.view === 'graph'}
          <GraphView />
        {:else}
          <NotesArea />
        {/if}
      </main>
    </div>
  {/if}
</div>

{#if app.phase === 'ready'}
  {#if app.palette}<Palette />{/if}
  {#if app.settings}<Settings />{/if}
  {#if app.importing}
    <div class="scrim center" style="z-index:90">
      <div class="importing card">
        <span class="spinner"></span>
        <span>{app.importing}</span>
      </div>
    </div>
  {/if}
{/if}
{#if app.menu}<ContextMenu />{/if}
{#if app.dialog}<Dialog />{/if}
<Toasts />

<style>
  .importing { display: flex; align-items: center; gap: 12px; padding: 18px 22px; border-radius: 12px; background: var(--surface); box-shadow: var(--shadow-lg, 0 12px 40px rgba(0, 0, 0, 0.25)); max-width: 420px; font-size: 14px; }
  .spinner { width: 18px; height: 18px; border-radius: 50%; border: 2.5px solid var(--border); border-top-color: var(--accent); animation: spin 0.8s linear infinite; flex: none; }
  @keyframes spin { to { transform: rotate(360deg); } }
</style>
