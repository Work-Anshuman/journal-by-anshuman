<script>
  import Icon from './Icon.svelte';
  import { app, toggleTask, selectNote, createNote, setNoteHtml, bumpRev } from '../lib/store.svelte.js';
  import { isoDate, friendlyDue, displayTitle, escapeHtml } from '../lib/util.js';

  let filter = $state('open');
  let newTask = $state('');
  let newDue = $state('');

  const today = isoDate();
  const all = $derived.by(() => {
    const out = [];
    for (const n of Object.values(app.notes)) {
      if (n.trashedAt || n.isTemplate) continue;
      for (const t of n.tasks || []) if (t.text) out.push({ ...t, note: n });
    }
    return out;
  });
  const groups = $derived.by(() => {
    const open = all.filter((t) => !t.checked);
    const done = all.filter((t) => t.checked);
    const g = [];
    if (filter !== 'done') {
      const byDue = (a, b) => (a.due || '').localeCompare(b.due || '') || a.note.updatedAt - b.note.updatedAt;
      const overdue = open.filter((t) => t.due && t.due < today).sort(byDue);
      const now = open.filter((t) => t.due === today);
      const later = open.filter((t) => t.due && t.due > today).sort(byDue);
      const none = open.filter((t) => !t.due).sort((a, b) => b.note.updatedAt - a.note.updatedAt);
      if (overdue.length) g.push({ id: 'overdue', title: 'Overdue', items: overdue });
      if (now.length) g.push({ id: 'today', title: 'Today', items: now });
      if (later.length) g.push({ id: 'later', title: 'Upcoming', items: later });
      if (none.length) g.push({ id: 'none', title: 'No due date', items: none });
    }
    if (filter !== 'open' && done.length) g.push({ id: 'done', title: 'Completed', items: done.slice(0, 300) });
    return g;
  });
  const openCount = $derived(all.filter((t) => !t.checked).length);

  function addTask(e) {
    e.preventDefault();
    const text = newTask.trim();
    if (!text) return;
    let inbox = Object.values(app.notes).find((n) => n.taskInbox && !n.trashedAt);
    if (!inbox) inbox = createNote({ title: 'My tasks', icon: '✅', taskInbox: true, html: '<ul data-type="taskList"></ul>' }, { select: false });
    const item = `<li data-type="taskItem" data-checked="false"${newDue ? ` data-due="${newDue}"` : ''}><label><input type="checkbox"><span></span></label><div><p>${escapeHtml(text)}</p></div></li>`;
    let html = inbox.html || '';
    const idx = html.lastIndexOf('</ul>');
    html = html.includes('data-type="taskList"') && idx >= 0 ? html.slice(0, idx) + item + html.slice(idx) : html + `<ul data-type="taskList">${item}</ul>`;
    setNoteHtml(inbox.id, html);
    bumpRev(inbox.id);
    newTask = '';
  }
</script>

<div class="view-pane">
  <div class="view-head">
    <h2><span class="nav-ic ic-tasks" style="width:34px;height:34px;border-radius:10px"><Icon name="tasks" size={20} stroke={1.9} /></span> Tasks</h2>
    <span class="muted" style="padding-bottom:6px">{openCount} open</span>
    <span class="spacer"></span>
    <div class="seg">
      <button class:on={filter === 'open'} onclick={() => (filter = 'open')}>Open</button>
      <button class:on={filter === 'all'} onclick={() => (filter = 'all')}>All</button>
      <button class:on={filter === 'done'} onclick={() => (filter = 'done')}>Done</button>
    </div>
  </div>
  <div class="view-scroll">
    <form class="row" style="margin:8px 0 4px" onsubmit={addTask}>
      <input class="input" placeholder="Add a task… (saved to “My tasks”)" bind:value={newTask} />
      <input class="input" type="date" bind:value={newDue} style="width:160px" title="Due date (optional)" />
      <button class="btn primary">Add</button>
    </form>
    {#each groups as g (g.id)}
      <div class="task-group">
        <h3 class:overdue={g.id === 'overdue'}>{g.title} <span class="chip muted">{g.items.length}</span></h3>
        {#each g.items as t (t.note.id + ':' + t.i)}
          <div class="task-row">
            <input type="checkbox" checked={t.checked} onchange={() => toggleTask(t.note.id, t.i)} aria-label="Done" />
            <span class="tr-text" class:done={t.checked}>{t.text}</span>
            {#if t.due}<span class="chip" class:muted={t.checked} style={!t.checked && t.due < today ? 'background:color-mix(in srgb,var(--danger) 14%,transparent);color:var(--danger)' : ''}>📅 {friendlyDue(t.due)}</span>{/if}
            <button class="tr-note" onclick={() => selectNote(t.note.id)} title="Open note">{t.note.icon || '📄'} {displayTitle(t.note)}</button>
          </div>
        {/each}
      </div>
    {:else}
      <div class="empty-state">
        <div class="big-ic"><Icon name="check" size={30} /></div>
        <h3>{filter === 'done' ? 'Nothing completed yet' : 'All clear!'}</h3>
        <p>Add checkboxes to any note with <kbd>/</kbd> → Checklist, or type <code>[]</code> and a space. They all show up here. Use <kbd>/</kbd> → Due date to schedule one.</p>
      </div>
    {/each}
  </div>
</div>
