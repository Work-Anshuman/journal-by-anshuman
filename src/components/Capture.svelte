<script>
  import { onMount, tick } from 'svelte';
  import { listen } from '@tauri-apps/api/event';
  import Icon from './Icon.svelte';
  import Logo from './Logo.svelte';
  import { app, applyTheme } from '../lib/store.svelte.js';
  import { api, win, errMsg } from '../lib/api.js';

  let title = $state('');
  let text = $state('');
  let error = $state('');
  let saving = $state(false);
  let saved = $state(false);
  let textEl = $state();

  async function loadTheme() {
    try {
      app.config = await api.getConfig();
      await applyTheme(false);
    } catch {}
  }

  async function reset() {
    title = '';
    text = '';
    error = '';
    saved = false;
    await tick();
    textEl?.focus();
  }

  onMount(() => {
    loadTheme();
    reset();
    const uns = [];
    listen('capture-open', () => reset()).then((u) => uns.push(u));
    listen('config-changed', (e) => {
      app.config = e.payload;
      applyTheme(false);
    }).then((u) => uns.push(u));
    return () => uns.forEach((u) => u());
  });

  async function save() {
    if (!text.trim() && !title.trim()) return hide();
    saving = true;
    try {
      await api.captureNote(title.trim(), text);
      saved = true;
      setTimeout(hide, 450);
    } catch (e) {
      error = errMsg(e);
    } finally {
      saving = false;
    }
  }

  function hide() {
    win.hide();
    title = '';
    text = '';
    saved = false;
  }

  function onKey(e) {
    if (e.key === 'Escape') {
      e.preventDefault();
      hide();
    } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      save();
    }
  }
</script>

<svelte:window onkeydown={onKey} />

<div class="mini">
  <div class="mini-bar" data-tauri-drag-region>
    <div class="brand"><Logo size={16} /> Quick note</div>
    <span class="spacer" data-tauri-drag-region></span>
    <div class="wc">
      <button class="close" title="Close (Esc)" onclick={hide}><Icon name="close" size={14} /></button>
    </div>
  </div>
  <div class="mini-body">
    <input class="title-input" placeholder="Title (optional)" bind:value={title} maxlength="200" spellcheck="true" />
    <textarea bind:this={textEl} bind:value={text} placeholder="Jot it down…" spellcheck="true"></textarea>
  </div>
  <div class="mini-foot">
    {#if error}
      <span style="color:var(--danger, #c42b1c)">{error}</span>
    {:else if saved}
      <span style="color:var(--success, #0f7b0f)"><Icon name="check" size={13} /> Saved securely</span>
    {:else}
      <span><Icon name="lock" size={12} /> Encrypted instantly, even while Journal is locked</span>
    {/if}
    <span class="spacer"></span>
    <button class="btn" onclick={hide}>Cancel</button>
    <button class="btn primary" disabled={saving} onclick={save}>Save <kbd>Ctrl ↵</kbd></button>
  </div>
</div>
