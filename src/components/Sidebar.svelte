<script>
  import Icon from './Icon.svelte';
  import TreeItem from './TreeItem.svelte';
  import { app, setView, newNote, openDaily, childrenOf, allTags, moveNote, lockNow } from '../lib/store.svelte.js';

  const notes = $derived(Object.values(app.notes));
  const counts = $derived.by(() => {
    const c = { all: 0, archive: 0, trash: 0, templates: 0, reminders: 0, tasks: 0 };
    for (const n of notes) {
      if (n.trashedAt) { c.trash++; continue; }
      if (n.isTemplate) { c.templates++; continue; }
      if (n.archived) c.archive++;
      else c.all++;
      if (n.reminder && !n.reminderDone) c.reminders++;
      for (const t of n.tasks || []) if (!t.checked) c.tasks++;
    }
    return c;
  });
  const roots = $derived(childrenOf(null).filter((n) => !n.archived));
  const tags = $derived(allTags());
  let rootDrop = $state(false);

  const TAG_COLORS = ['#7c5cff', '#e0408a', '#1fb77a', '#ff8a3d', '#2f7cf6', '#e0b400', '#0ea5a4', '#b14de0'];
  const tagColor = (t) => TAG_COLORS[[...t].reduce((a, c) => a + c.charCodeAt(0), 0) % TAG_COLORS.length];

  const nav = [
    { v: 'all', label: 'All notes', icon: 'notes', cls: 'ic-all', count: 'all' },
    { v: 'today', label: 'Today', icon: 'today', cls: 'ic-today' },
    { v: 'tasks', label: 'Tasks', icon: 'tasks', cls: 'ic-tasks', count: 'tasks' },
    { v: 'reminders', label: 'Reminders', icon: 'bell', cls: 'ic-rem', count: 'reminders' },
    { v: 'graph', label: 'Graph', icon: 'graph', cls: 'ic-graph' },
  ];
  const navBottom = [
    { v: 'templates', label: 'Templates', icon: 'template', cls: 'ic-tpl', count: 'templates' },
    { v: 'archive', label: 'Archive', icon: 'archive', cls: 'ic-arc', count: 'archive' },
    { v: 'trash', label: 'Trash', icon: 'trash', cls: 'ic-trash', count: 'trash' },
  ];

  function go(v) {
    if (v === 'today') openDaily();
    else setView(v);
  }

  function onRootDrop(e) {
    e.preventDefault();
    rootDrop = false;
    const id = e.dataTransfer.getData('text/x-note-id');
    if (id) moveNote(id, null);
  }
</script>

<aside class="sidebar" class:collapsed={app.config.sidebarCollapsed || app.focusMode}>
  <div class="side-actions">
    <button class="btn new-btn" onclick={() => newNote()} title="New note (Ctrl+N)"><Icon name="plus" size={17} /> New note <kbd style="margin-left:auto">Ctrl N</kbd></button>
  </div>
  <nav class="nav">
    {#each nav as item}
      <button class="nav-item" class:active={app.view === item.v} onclick={() => go(item.v)}>
        <span class="nav-ic {item.cls}"><Icon name={item.icon} size={14} stroke={1.9} /></span>
        {item.label}
        {#if item.count && counts[item.count]}<span class="count">{counts[item.count]}</span>{/if}
      </button>
    {/each}
  </nav>

  <div class="side-section grow">
    <div
      class="side-head"
      class:drop={rootDrop}
      role="group"
      ondragover={(e) => { if (e.dataTransfer.types.includes('text/x-note-id')) { e.preventDefault(); rootDrop = true; } }}
      ondragleave={() => (rootDrop = false)}
      ondrop={onRootDrop}
    >
      PAGES
      <span class="spacer"></span>
      <button class="icon-btn" title="New page" onclick={() => newNote(null)}><Icon name="plus" size={15} /></button>
    </div>
    <div class="side-scroll">
      {#each roots as n (n.id)}
        <TreeItem note={n} depth={0} />
      {:else}
        <div class="muted" style="padding:6px 10px;font-size:12.5px">No pages yet</div>
      {/each}
    </div>
  </div>

  {#if tags.length}
    <div class="side-section" style="max-height:30%">
      <div class="side-head">TAGS</div>
      <div class="side-scroll">
        {#each tags as [t, c] (t)}
          <button class="tag-item" class:active={app.view === 'tag:' + t} onclick={() => setView('tag:' + t)}>
            <span class="tag-dot" style="background:{tagColor(t)}"></span>{t}<span class="count">{c}</span>
          </button>
        {/each}
      </div>
    </div>
  {/if}

  <nav class="nav" style="margin-top:10px">
    {#each navBottom as item}
      <button class="nav-item" class:active={app.view === item.v} onclick={() => go(item.v)}>
        <span class="nav-ic {item.cls}"><Icon name={item.icon} size={14} stroke={1.9} /></span>
        {item.label}
        {#if counts[item.count]}<span class="count">{counts[item.count]}</span>{/if}
      </button>
    {/each}
  </nav>
  <div class="side-foot">
    <span class="vault-badge" title="Your notes are encrypted with AES-256 on this PC"><Icon name="shield" size={14} /> Encrypted</span>
    <span class="spacer"></span>
    <button class="icon-btn small" title="Lock (Ctrl+L)" onclick={lockNow}><Icon name="lock" size={15} /></button>
    <button class="icon-btn small" title="Settings" onclick={() => (app.settings = 'general')}><Icon name="settings" size={15} /></button>
  </div>
</aside>
