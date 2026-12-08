<script>
  import Icon from './Icon.svelte';
  import TreeItem from './TreeItem.svelte';
  import { app, selectNote, childrenOf, newNote, moveNote, updateNote } from '../lib/store.svelte.js';
  import { noteMenu } from '../lib/menus.js';
  import { displayTitle } from '../lib/util.js';

  let { note, depth = 0 } = $props();
  let over = $state(false);
  const kids = $derived(childrenOf(note.id).filter((n) => !n.archived));
  const open = $derived(!!note.expanded);

  function toggle(e) {
    e.stopPropagation();
    updateNote(note.id, { expanded: !note.expanded }, { touch: false, delay: 1500 });
  }
  function addChild(e) {
    e.stopPropagation();
    if (!note.expanded) updateNote(note.id, { expanded: true }, { touch: false, delay: 1500 });
    newNote(note.id);
  }
  function onDragStart(e) {
    e.dataTransfer.setData('text/x-note-id', note.id);
    e.dataTransfer.effectAllowed = 'move';
  }
  function onDrop(e) {
    e.preventDefault();
    e.stopPropagation();
    over = false;
    const id = e.dataTransfer.getData('text/x-note-id');
    if (id && id !== note.id && moveNote(id, note.id) && !note.expanded) updateNote(note.id, { expanded: true }, { touch: false, delay: 1500 });
  }
</script>

<div
  class="tree-item"
  class:active={app.selectedId === note.id}
  class:drop-target={over}
  style="padding-left:{4 + depth * 14}px"
  draggable="true"
  role="treeitem"
  aria-selected={app.selectedId === note.id}
  tabindex="-1"
  ondragstart={onDragStart}
  ondragover={(e) => { if (e.dataTransfer.types.includes('text/x-note-id')) { e.preventDefault(); over = true; } }}
  ondragleave={() => (over = false)}
  ondrop={onDrop}
  onclick={() => selectNote(note.id)}
  onkeydown={(e) => e.key === 'Enter' && selectNote(note.id)}
  oncontextmenu={(e) => noteMenu(e, note)}
>
  <button class="twisty" class:open style:visibility={kids.length ? 'visible' : 'hidden'} onclick={toggle} tabindex="-1" aria-label="Expand">
    <Icon name="chevronRight" size={13} stroke={2} />
  </button>
  <span class="t-icon">{#if note.icon}{note.icon}{:else}<Icon name="page" size={15} />{/if}</span>
  <span class="t-title">{displayTitle(note)}</span>
  <span class="t-actions">
    <button class="icon-btn small" title="More" onclick={(e) => noteMenu(e, note)}><Icon name="more" size={15} /></button>
    <button class="icon-btn small" title="Add a page inside" onclick={addChild}><Icon name="plus" size={15} /></button>
  </span>
</div>
{#if open}
  {#each kids as k (k.id)}
    <TreeItem note={k} depth={depth + 1} />
  {/each}
{/if}
