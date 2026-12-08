<script>
  import { tick, onMount } from 'svelte';
  import Icon from './Icon.svelte';
  import {
    app, selectNote, setView, newNote, openDaily, lockNow, setConfig, createNote, moveNote, descendantsOf,
    newFromTemplate, togglePin, updateNote,
  } from '../lib/store.svelte.js';
  import { commands } from '../lib/commands.js';
  import { queryTerms, scoreNote, snippet, highlightParts, displayTitle, relTime, norm } from '../lib/util.js';

  let q = $state(app.palette?.mode === 'commands' ? '>' : '');
  let idx = $state(0);
  let input = $state();
  let listEl = $state();
  const mode = $derived(app.palette?.mode || 'search');

  onMount(() => tick().then(() => input?.focus()));

  const items = $derived.by(() => {
    if (mode === 'move') {
      const self = app.notes[app.palette.noteId];
      if (!self) return [];
      const banned = new Set([self.id, ...descendantsOf(self.id).map((d) => d.id)]);
      const terms = queryTerms(q);
      const pages = Object.values(app.notes)
        .filter((n) => !n.trashedAt && !n.isTemplate && !banned.has(n.id))
        .filter((n) => !terms.length || terms.every((t) => norm(n.title).includes(t)))
        .sort((a, b) => b.updatedAt - a.updatedAt)
        .slice(0, 60)
        .map((n) => ({ kind: 'move', title: displayTitle(n), sub: n.parentId ? `inside ${displayTitle(app.notes[n.parentId])}` : 'Top level page', icon: n.icon, ic: 'page', run: () => moveNote(self.id, n.id) && selectNote(self.id) }));
      return [{ kind: 'move', title: 'Top level', sub: 'Not inside any page', ic: 'folder', run: () => moveNote(self.id, null) }, ...pages];
    }
    const isCmd = q.startsWith('>');
    const text = isCmd ? q.slice(1) : q;
    const terms = queryTerms(text);
    const cmds = commands()
      .filter((c) => !terms.length || terms.every((t) => norm(`${c.title} ${c.keys || ''}`).includes(t)))
      .map((c) => ({ ...c, kind: 'cmd' }));
    if (isCmd) return cmds;
    const notes = Object.values(app.notes)
      .filter((n) => !n.trashedAt)
      .map((n) => [n, scoreNote(n, terms)])
      .filter(([, s]) => s > 0)
      .sort((a, b) => (terms.length ? b[1] - a[1] : b[0].updatedAt - a[0].updatedAt))
      .slice(0, terms.length ? 40 : 12)
      .map(([n]) => ({
        kind: 'note',
        title: displayTitle(n),
        sub: snippet(n.text, terms, 110) || (n.isTemplate ? 'Template' : n.archived ? 'Archived' : relTime(n.updatedAt)),
        icon: n.icon,
        ic: 'page',
        terms,
        run: () => {
          if (n.archived && app.view !== 'archive') app.view = 'archive';
          if (n.isTemplate && app.view !== 'templates') app.view = 'templates';
          selectNote(n.id);
        },
      }));
    const out = [...notes];
    if (text.trim()) out.push({ kind: 'cmd', title: `Create note “${text.trim()}”`, ic: 'plus', run: () => createNote({ title: text.trim() }) });
    out.push(...cmds.slice(0, terms.length ? 6 : 8));
    return out;
  });

  $effect(() => {
    q;
    idx = 0;
  });
  $effect(() => {
    idx;
    tick().then(() => listEl?.querySelector('.pal-item.active')?.scrollIntoView({ block: 'nearest' }));
  });

  function close() {
    app.palette = null;
  }
  function choose(it) {
    close();
    it?.run();
  }
  function onKey(e) {
    if (e.key === 'ArrowDown') { e.preventDefault(); idx = Math.min(items.length - 1, idx + 1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); idx = Math.max(0, idx - 1); }
    else if (e.key === 'Enter') { e.preventDefault(); choose(items[idx]); }
    else if (e.key === 'Escape') { e.preventDefault(); close(); }
  }
</script>

<div class="scrim" role="presentation" onmousedown={(e) => e.target === e.currentTarget && close()}>
  <div class="palette" role="dialog" aria-label="Command palette">
    <div class="palette-input">
      <Icon name={mode === 'move' ? 'move' : q.startsWith('>') ? 'sparkle' : 'search'} size={18} />
      <input
        bind:this={input}
        bind:value={q}
        onkeydown={onKey}
        spellcheck="false"
        placeholder={mode === 'move' ? `Move “${displayTitle(app.notes[app.palette.noteId])}” into…` : 'Search notes, or type > for commands'}
      />
    </div>
    <div class="palette-list" bind:this={listEl}>
      {#each items as it, i}
        {#if i === 0 || (items[i - 1].kind !== it.kind && mode !== 'move')}
          <div class="pm-group">{it.kind === 'note' ? 'Notes' : it.kind === 'move' ? 'Pages' : 'Commands'}</div>
        {/if}
        <button class="pal-item" class:active={i === idx} onmousemove={() => (idx = i)} onclick={() => choose(it)}>
          <span class="pi-ic">{#if it.icon}{it.icon}{:else}<Icon name={it.ic || 'sparkle'} size={17} />{/if}</span>
          <span class="pi-main">
            <div class="pi-title">
              {#if it.terms}{#each highlightParts(it.title, it.terms) as p}{#if p.hit}<mark class="hit">{p.text}</mark>{:else}{p.text}{/if}{/each}{:else}{it.title}{/if}
            </div>
            {#if it.sub}<div class="pi-sub">{#if it.terms}{#each highlightParts(it.sub, it.terms) as p}{#if p.hit}<mark class="hit">{p.text}</mark>{:else}{p.text}{/if}{/each}{:else}{it.sub}{/if}</div>{/if}
          </span>
          {#if it.hint}<kbd>{it.hint}</kbd>{/if}
        </button>
      {:else}
        <div class="pm-empty">Nothing found</div>
      {/each}
    </div>
    <div class="palette-foot">
      <span><kbd>↑</kbd> <kbd>↓</kbd> to move</span><span><kbd>Enter</kbd> to open</span><span><kbd>Esc</kbd> to close</span>
      {#if mode === 'search'}<span class="spacer"></span><span>Type <kbd>&gt;</kbd> for commands</span>{/if}
    </div>
  </div>
</div>
