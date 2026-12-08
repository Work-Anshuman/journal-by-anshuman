<script>
  import { onMount } from 'svelte';
  import Icon from './Icon.svelte';
  import Logo from './Logo.svelte';
  import { win } from '../lib/api.js';
  import { app, lockNow, goBack, goForward } from '../lib/store.svelte.js';
  import { setConfig } from '../lib/store.svelte.js';

  let { mini = false, title = '' } = $props();
  let maximized = $state(false);

  onMount(() => {
    const sync = async () => (maximized = await win.isMaximized().catch(() => false));
    sync();
    let un;
    win.onResized(sync).then((u) => (un = u));
    return () => un?.();
  });

  const toggleSidebar = () => setConfig({ sidebarCollapsed: !app.config.sidebarCollapsed });
</script>

<header class="titlebar" data-tauri-drag-region>
  <div class="brand" data-tauri-drag-region>
    <Logo size={18} />
    <span data-tauri-drag-region>{title || 'Journal'} <small data-tauri-drag-region>{mini ? '' : 'By Anshuman'}</small></span>
  </div>
  {#if app.phase === 'ready' && !mini}
    <button class="icon-btn small" title="Show or hide sidebar (Ctrl+\)" onclick={toggleSidebar}><Icon name="sidebar" size={16} /></button>
    <button class="icon-btn small" title="Back (Alt+←)" onclick={goBack}><Icon name="back" size={16} /></button>
    <button class="icon-btn small" title="Forward (Alt+→)" onclick={goForward} style="transform:scaleX(-1)"><Icon name="back" size={16} /></button>
    <button class="search-trigger" onclick={() => (app.palette = { mode: 'search' })}>
      <Icon name="search" size={15} /> Search notes and commands <kbd>Ctrl K</kbd>
    </button>
  {/if}
  <div class="spacer" data-tauri-drag-region></div>
  {#if app.phase === 'ready' && !mini}
    <button class="icon-btn small" title="Lock now (Ctrl+L)" onclick={lockNow}><Icon name="lock" size={16} /></button>
    <button class="icon-btn small" title="Settings (Ctrl+,)" onclick={() => (app.settings = 'general')}><Icon name="settings" size={16} /></button>
  {/if}
  <div class="wc">
    <button title="Minimize" onclick={() => win.minimize()}><Icon name="minimize" size={14} stroke={1.3} /></button>
    {#if !mini}
      <button title={maximized ? 'Restore' : 'Maximize'} onclick={() => win.toggleMaximize()}>
        <Icon name={maximized ? 'restore' : 'maximize'} size={13} stroke={1.3} />
      </button>
    {/if}
    <button class="close" title="Close" onclick={() => win.close()}><Icon name="close" size={14} stroke={1.3} /></button>
  </div>
</header>
