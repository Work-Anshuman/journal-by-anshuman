<script>
  import Icon from './Icon.svelte';
  import NoteEditor from './NoteEditor.svelte';
  import { app, matchesView, selectNote, newNote, setConfig, emptyTrash, openMenu, setView } from '../lib/store.svelte.js';
  import { noteMenu } from '../lib/menus.js';
  import { queryTerms, scoreNote, snippet, highlightParts, relTime, reminderLabel, displayTitle, parseHtml } from '../lib/util.js';

  let searchEl = $state();
  let limit = $state(300);

  const terms = $derived(queryTerms(app.query));
  const viewTitle = $derived.by(() => {
    const v = app.view;
    if (v.startsWith('tag:')) return '#' + v.slice(4);
    return { all: 'All notes', archive: 'Archive', trash: 'Trash', templates: 'Templates', reminders: 'Reminders' }[v] || 'Notes';
  });
  const sortKey = $derived(app.config.sort || 'updated');

  const list = $derived.by(() => {
    let arr = Object.values(app.notes).filter((n) => matchesView(n, app.view));
    if (terms.length) {
      return arr
        .map((n) => [n, scoreNote(n, terms)])
        .filter(([, s]) => s > 0)
        .sort((a, b) => b[1] - a[1])
        .map(([n]) => n);
    }
    const cmp =
      app.view === 'reminders'
        ? (a, b) => (a.reminder || 0) - (b.reminder || 0)
        : app.view === 'trash'
          ? (a, b) => b.trashedAt - a.trashedAt
          : sortKey === 'title'
            ? (a, b) => displayTitle(a).localeCompare(displayTitle(b))
            : sortKey === 'created'
              ? (a, b) => b.createdAt - a.createdAt
              : (a, b) => b.updatedAt - a.updatedAt;
    arr.sort(cmp);
    if (app.view !== 'trash' && app.view !== 'reminders') arr.sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0));
    return arr;
  });
  const pinnedCount = $derived(terms.length || app.view === 'trash' ? 0 : list.filter((n) => n.pinned).length);
  const grid = $derived(app.config.listView === 'grid');
  const shown = $derived(list.slice(0, limit));

  function sortMenu(e) {
    const opt = (k, label) => ({ label: (sortKey === k ? '✓  ' : '     ') + label, run: () => setConfig({ sort: k }) });
    openMenu(e, [opt('updated', 'Last edited'), opt('created', 'Date created'), opt('title', 'Title (A–Z)')]);
  }

  function firstImage(n) {
    if (!n.html.includes('<img')) return null;
    const img = parseHtml(n.html).querySelector('img[src]');
    return img?.getAttribute('src') || null;
  }

  export function focusSearch() {
    searchEl?.focus();
    searchEl?.select();
  }
  $effect(() => {
    if (app.focusListSearch) {
      app.focusListSearch = false;
      focusSearch();
    }
  });
</script>

{#snippet hl(text)}
  {#each highlightParts(text, terms) as p}{#if p.hit}<mark class="hit">{p.text}</mark>{:else}{p.text}{/if}{/each}
{/snippet}

{#snippet header()}
  <div class="list-head">
    <div class="row">
      <h2>{viewTitle}</h2>
      <span class="spacer"></span>
      {#if app.view === 'trash'}
        <button class="btn small" onclick={emptyTrash} disabled={!list.length}>Empty trash</button>
      {:else}
        <button class="icon-btn" title="Sort" onclick={sortMenu}><Icon name="list" size={17} /></button>
        <button class="icon-btn" class:on={grid} title={grid ? 'Cards view: on (click for list)' : 'Cards view'} onclick={() => setConfig({ listView: grid ? 'list' : 'grid' })}>
          <Icon name="grid" size={17} />
        </button>
        <button class="icon-btn" title="New note (Ctrl+N)" onclick={() => newNote()}><Icon name="plus" size={18} /></button>
      {/if}
    </div>
    <div class="list-tools">
      <div class="search-box">
        <Icon name="search" size={15} />
        <input class="input" placeholder="Search {viewTitle.toLowerCase()}" bind:value={app.query} bind:this={searchEl}
          onkeydown={(e) => e.key === 'Escape' && ((app.query = ''), e.currentTarget.blur())} spellcheck="false" />
      </div>
    </div>
    <div class="sub">
      {list.length} note{list.length === 1 ? '' : 's'}
      {#if app.view === 'trash'} · deleted forever after 30 days{/if}
      {#if terms.length} · <button class="link-btn" onclick={() => (app.query = '')}>Clear search</button>{/if}
    </div>
  </div>
{/snippet}

{#snippet empty()}
  <div class="empty-state">
    <div class="big-ic"><Icon name={app.view === 'trash' ? 'trash' : app.view === 'archive' ? 'archive' : terms.length ? 'search' : 'sparkle'} size={30} /></div>
    {#if terms.length}
      <h3>No matches</h3><p>Nothing matches “{app.query}”. Try other words.</p>
    {:else if app.view === 'trash'}
      <h3>Trash is empty</h3><p>Deleted notes stay here for 30 days.</p>
    {:else if app.view === 'archive'}
      <h3>Nothing archived</h3><p>Archive notes you want to keep but not see every day.</p>
    {:else if app.view === 'templates'}
      <h3>No templates</h3><p>Create a note here, or save any note as a template from its ⋯ menu.</p>
    {:else if app.view === 'reminders'}
      <h3>No reminders</h3><p>Use the bell button on a note to get a Windows notification.</p>
    {:else}
      <h3>A blank page</h3><p>Create your first note to get started.</p>
      <button class="btn primary" onclick={() => newNote()}>New note</button>
    {/if}
  </div>
{/snippet}

{#if grid && !(app.gridOpen && app.selectedId)}
  <div class="grid-pane">
    {@render header()}
    <div class="grid-scroll">
      {#if !list.length}{@render empty()}{/if}
      <div class="cards">
        {#each shown as n (n.id)}
          {@const img = firstImage(n)}
          <button class="card" data-color={n.color} onclick={() => selectNote(n.id)} oncontextmenu={(e) => noteMenu(e, n)}>
            {#if img}<img class="c-img" src={img} alt="" loading="lazy" />{/if}
            {#if n.pinned}<span class="c-pin"><Icon name="pinFill" size={15} /></span>{/if}
            {#if n.title || n.icon}<div class="c-title">{#if n.icon}<span>{n.icon}</span>{/if}<span>{@render hl(displayTitle(n))}</span></div>{/if}
            {#if n.tasks?.length && n.tasks.length >= (n.text.split('\n').filter(Boolean).length - 1)}
              <ul class="c-tasks">
                {#each n.tasks.slice(0, 8) as t}<li class:done={t.checked}>{t.checked ? '☑' : '☐'} {t.text || '…'}</li>{/each}
                {#if n.tasks.length > 8}<li class="muted">+{n.tasks.length - 8} more</li>{/if}
              </ul>
            {:else if n.text}
              <div class="c-body">{@render hl(snippet(n.text, terms, 420))}</div>
            {/if}
            {#if n.tags?.length || n.reminder}
              <div class="c-meta">
                {#if n.reminder}<span class="chip muted"><Icon name="bell" size={11} /> {reminderLabel(n.reminder)}</span>{/if}
                {#each n.tags.slice(0, 3) as t}<span class="chip muted">#{t}</span>{/each}
              </div>
            {/if}
          </button>
        {/each}
      </div>
      {#if list.length > limit}<div class="row" style="justify-content:center"><button class="btn" onclick={() => (limit += 300)}>Show more</button></div>{/if}
    </div>
  </div>
{:else if grid}
  <NoteEditor id={app.selectedId} onBack={() => (app.gridOpen = false)} />
{:else}
  <div class="list-pane">
    {@render header()}
    <div class="list-scroll">
      {#if !list.length}{@render empty()}{/if}
      {#each shown as n, i (n.id)}
        {#if pinnedCount && i === 0}<div class="list-group">Pinned</div>{/if}
        {#if pinnedCount && i === pinnedCount}<div class="list-group">Others</div>{/if}
        <button class="note-row" class:active={app.selectedId === n.id} data-color={n.color} onclick={() => selectNote(n.id)} oncontextmenu={(e) => noteMenu(e, n)}>
          <div class="r-top">
            {#if n.icon}<span>{n.icon}</span>{/if}
            <span class="r-title">{@render hl(displayTitle(n))}</span>
            {#if n.pinned}<span class="pin"><Icon name="pinFill" size={13} /></span>{/if}
            <span class="r-date">{relTime(app.view === 'trash' ? n.trashedAt : n.updatedAt)}</span>
          </div>
          {#if n.text}<div class="r-snip">{@render hl(snippet(n.text, terms))}</div>{/if}
          {#if n.tags?.length || n.reminder || n.tasks?.length}
            <div class="r-meta">
              {#if n.reminder}<span class="chip muted" class:warn={!n.reminderDone && n.reminder < Date.now()}><Icon name="bell" size={11} /> {reminderLabel(n.reminder)}</span>{/if}
              {#if n.tasks?.length}<span class="chip muted"><Icon name="tasks" size={11} /> {n.tasks.filter((t) => t.checked).length}/{n.tasks.length}</span>{/if}
              {#each n.tags.slice(0, 3) as t}<span class="chip">#{t}</span>{/each}
            </div>
          {/if}
        </button>
      {/each}
      {#if list.length > limit}<div class="row" style="justify-content:center;padding:8px"><button class="btn small" onclick={() => (limit += 300)}>Show more</button></div>{/if}
    </div>
  </div>
  <NoteEditor id={app.selectedId} />
{/if}
