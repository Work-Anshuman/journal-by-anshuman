<script>
  import { untrack, tick, onDestroy } from 'svelte';
  import Icon from './Icon.svelte';
  import Popover from './Popover.svelte';
  import {
    app, updateNote, setNoteHtml, selectNote, ancestorsOf, childrenOf, backlinksOf, findByTitle, createNote,
    restoreNotes, deleteForever, togglePin, setReminder, newNote, toast, promptDialog, allTags, newFromTemplate,
  } from '../lib/store.svelte.js';
  import { createEditor } from '../lib/editor.js';
  import { noteMenu, openSticky, exportMenu } from '../lib/menus.js';
  import {
    NOTE_COLORS, EMOJIS, displayTitle, relTime, reminderLabel, toLocalInput, queryTerms, scoreNote, snippet, debounce,
  } from '../lib/util.js';

  let { id, onBack = null } = $props();

  const note = $derived(id ? app.notes[id] : null);
  const editable = $derived(!!note && !note.trashedAt);
  const rev = $derived(id ? app.revs[id] || 0 : 0);
  const crumbs = $derived(note ? ancestorsOf(note.id) : []);
  const kids = $derived(note ? childrenOf(note.id) : []);
  const backlinks = $derived(note ? backlinksOf(note.id) : []);
  const words = $derived(note ? (note.text.match(/\S+/g) || []).length : 0);
  const tagSuggestions = $derived(allTags().map(([t]) => t));
  const templates = $derived(Object.values(app.notes).filter((n) => n.isTemplate && !n.trashedAt));

  let mountEl = $state();
  let titleEl = $state();
  let editor = $state.raw(null);
  let pop = $state(null); // { kind, anchor }
  let bubble = $state(null); // { x, y }
  let tagInput = $state('');
  let customWhen = $state('');

  // ---- editor lifecycle ----------------------------------------------------
  $effect(() => {
    const nid = id;
    const canEdit = editable;
    const spell = app.config.spellcheck;
    rev; // re-create when the note changed elsewhere
    if (!nid || !mountEl) return;
    let instance;
    let sync;
    untrack(() => {
      sync = debounce((ed) => setNoteHtml(nid, ed.getHTML()), 280);
      instance = createEditor({
        element: mountEl,
        content: app.notes[nid]?.html || '',
        editable: canEdit,
        spellcheck: spell,
        onUpdate: (ed) => sync(ed),
        getNote: (lid) => app.notes[lid],
        findByTitle,
        searchNotes: (q) => {
          const terms = queryTerms(q);
          return Object.values(app.notes)
            .filter((n) => n.id !== nid && !n.trashedAt && !n.isTemplate)
            .map((n) => [n, terms.length ? scoreNote({ ...n, text: '' }, terms) : n.updatedAt])
            .filter(([, s]) => s > 0)
            .sort((a, b) => b[1] - a[1])
            .map(([n]) => n);
        },
        createNote: (title) => createNote({ title }, { select: false }),
        openLink: (attrs) => {
          let target = attrs.id ? app.notes[attrs.id] : null;
          if (!target || target.trashedAt) target = findByTitle(attrs.title || '');
          if (!target) target = createNote({ title: attrs.title || 'Untitled' }, { select: false });
          setTimeout(() => selectNote(target.id));
          return target.id;
        },
        createSubPage: () => {
          const n = createNote({ title: 'Untitled page', parentId: nid }, { select: false });
          updateNote(nid, { expanded: true }, { touch: false });
          toast('Sub-page created. Click the link to open it.', 'success');
          return n;
        },
        promptMath: (latex) =>
          promptDialog('Math formula', 'Write LaTeX, for example  \\frac{a}{b}  or  x^2 + y^2 = z^2.  Leave empty to remove.', latex || '', 'Save', 'E = mc^2'),
        toast,
      });
      instance.on('transaction', ({ editor: ed }) => updateBubble(ed));
      instance.on('blur', () => setTimeout(() => (document.activeElement?.closest?.('.bubble') ? null : (bubble = null)), 120));
      editor = instance;
      if (app.focusTitle === nid) {
        app.focusTitle = null;
        tick().then(() => titleEl?.focus());
      }
    });
    return () => {
      sync.flush?.(instance);
      instance.destroy();
      editor = null;
      bubble = null;
    };
  });

  function updateBubble(ed) {
    const { from, to, empty } = ed.state.selection;
    if (empty || !ed.isEditable || ed.isActive('codeBlock') || ed.state.selection.node) {
      bubble = null;
      return;
    }
    const a = ed.view.coordsAtPos(from);
    const b = ed.view.coordsAtPos(to);
    const x = Math.max(12, Math.min((a.left + b.right) / 2 - 150, window.innerWidth - 320));
    const y = a.top - 46 < 50 ? b.bottom + 8 : a.top - 46;
    bubble = { x, y };
  }

  async function setLink() {
    const prev = editor.getAttributes('link').href || '';
    let url = await promptDialog('Add link', 'Paste a web address. Leave empty to remove the link.', prev, 'Apply', 'https://');
    if (url == null) return editor.commands.focus();
    url = url.trim();
    if (!url) return editor.chain().focus().extendMarkRange('link').unsetLink().run();
    if (!/^(https?:|mailto:)/i.test(url)) url = (url.includes('@') && !url.includes('/') ? 'mailto:' : 'https://') + url;
    editor.chain().focus().extendMarkRange('link').setLink({ href: url }).run();
  }

  // ---- header actions ------------------------------------------------------
  function openPop(kind, e) {
    pop = { kind, anchor: e.currentTarget.getBoundingClientRect() };
    if (kind === 'reminder') customWhen = toLocalInput(note.reminder || Date.now() + 3600_000);
  }

  function onTitleKey(e) {
    if (e.key === 'Enter') {
      e.preventDefault();
      editor?.commands.focus('start');
    }
  }

  function addTag() {
    const t = tagInput.trim().replace(/^#/, '').replace(/\s+/g, '-').toLowerCase().slice(0, 40);
    tagInput = '';
    if (!t || note.tags.includes(t)) return;
    updateNote(note.id, { tags: [...note.tags, t] });
  }
  function onTagKey(e) {
    if (e.key === 'Enter' || e.key === ',') {
      e.preventDefault();
      addTag();
    } else if (e.key === 'Backspace' && !tagInput && note.tags.length) {
      updateNote(note.id, { tags: note.tags.slice(0, -1) });
    }
  }
  const removeTag = (t) => updateNote(note.id, { tags: note.tags.filter((x) => x !== t) });

  function quickTimes() {
    const now = new Date();
    const later = new Date(now);
    if (now.getHours() < 17) later.setHours(18, 0, 0, 0);
    else later.setTime(now.getTime() + 3 * 3600_000);
    const tomorrow = new Date(now);
    tomorrow.setDate(now.getDate() + 1);
    tomorrow.setHours(9, 0, 0, 0);
    const monday = new Date(now);
    monday.setDate(now.getDate() + ((8 - now.getDay()) % 7 || 7));
    monday.setHours(9, 0, 0, 0);
    return [
      ['Later today', later],
      ['Tomorrow morning', tomorrow],
      ['Next Monday', monday],
    ];
  }
  function remind(ts) {
    setReminder(note.id, ts);
    pop = null;
    if (ts) toast(`Reminder set for ${reminderLabel(ts)}`, 'success');
  }

  onDestroy(() => (bubble = null));
</script>

{#if !note}
  <div class="editor-pane">
    <div class="ed-toolbar" data-tauri-drag-region></div>
    <div class="empty-state" style="flex:1;align-content:center">
      <div class="big-ic"><Icon name="notes" size={30} /></div>
      <h3>Pick a note, or start a new one</h3>
      <p>Press <kbd>Ctrl N</kbd> for a new note, <kbd>Ctrl K</kbd> to search, or <kbd>Ctrl D</kbd> for today’s page.</p>
      <div class="row">
        <button class="btn primary" onclick={() => newNote()}><Icon name="plus" size={16} /> New note</button>
        {#if templates.length}
          <button class="btn" onclick={(e) => openPop('template', e)}><Icon name="template" size={16} /> From template</button>
        {/if}
      </div>
    </div>
  </div>
{:else}
  <div class="editor-pane" data-color={note.color}>
    <div class="ed-toolbar">
      {#if onBack}<button class="icon-btn" title="Back to cards" onclick={onBack}><Icon name="back" size={17} /></button>{/if}
      <div class="crumbs">
        {#each crumbs as c (c.id)}
          <button onclick={() => selectNote(c.id)}>{c.icon ? c.icon + ' ' : ''}{displayTitle(c)}</button><span class="sep">/</span>
        {/each}
        <button style="color:var(--text)" onclick={() => titleEl?.focus()}>{note.icon ? note.icon + ' ' : ''}{displayTitle(note)}</button>
      </div>
      {#if editable}
        <button class="icon-btn" class:on={note.pinned} title={note.pinned ? 'Unpin' : 'Pin to top'} onclick={() => togglePin(note.id)}>
          <Icon name={note.pinned ? 'pinFill' : 'pin'} size={17} />
        </button>
        <button class="icon-btn" title="Color" onclick={(e) => openPop('color', e)}><Icon name="palette" size={17} /></button>
        <button class="icon-btn" class:on={note.reminder && !note.reminderDone} title="Remind me" onclick={(e) => openPop('reminder', e)}><Icon name="bell" size={17} /></button>
        <button class="icon-btn" title="Open as sticky note" onclick={() => openSticky(note)}><Icon name="sticky" size={17} /></button>
        <button class="icon-btn" title="Export" onclick={(e) => exportMenu(e, note)}><Icon name="download" size={17} /></button>
        <button class="icon-btn" title={app.focusMode ? 'Exit focus mode (F11)' : 'Focus mode (F11)'} class:on={app.focusMode} onclick={() => (app.focusMode = !app.focusMode)}><Icon name="focus" size={17} /></button>
      {/if}
      <button class="icon-btn" title="More" onclick={(e) => noteMenu(e, note)}><Icon name="more" size={18} /></button>
    </div>

    {#if note.trashedAt}
      <div class="banner danger">
        <Icon name="trash" size={16} /> This note is in the trash.
        <span class="spacer"></span>
        <button class="btn small" onclick={() => restoreNotes([note.id])}>Restore</button>
        <button class="btn small danger" onclick={() => deleteForever([note.id])}>Delete forever</button>
      </div>
    {:else if note.isTemplate}
      <div class="banner">
        <Icon name="template" size={16} /> This is a template. Use <code>{'{{date}}'}</code>, <code>{'{{time}}'}</code> or <code>{'{{title}}'}</code> as placeholders.
        <span class="spacer"></span>
        <button class="btn small primary" onclick={() => newFromTemplate(note.id)}>Use template</button>
      </div>
    {:else if note.archived}
      <div class="banner"><Icon name="archive" size={16} /> Archived. It’s hidden from All notes but still searchable.</div>
    {/if}

    <div class="ed-scroll">
      <div class="ed-inner">
        <div class="ed-head">
          {#if note.icon}
            <button class="note-icon-btn" title="Change icon" disabled={!editable} onclick={(e) => openPop('emoji', e)}>{note.icon}</button>
          {:else if editable}
            <button class="btn ghost small add-icon" onclick={(e) => openPop('emoji', e)}><Icon name="emoji" size={15} /> Add icon</button>
          {/if}
          <textarea
            class="title-input"
            rows="1"
            placeholder="Untitled"
            bind:this={titleEl}
            value={note.title}
            readonly={!editable}
            spellcheck={app.config.spellcheck}
            style="field-sizing:content"
            oninput={(e) => updateNote(note.id, { title: e.currentTarget.value.replace(/\n/g, ' ') })}
            onkeydown={onTitleKey}
          ></textarea>
          <div class="props">
            {#each note.tags as t (t)}
              <span class="tag-chip">#{t}{#if editable}<button title="Remove tag" onclick={() => removeTag(t)}><Icon name="close" size={11} stroke={2} /></button>{/if}</span>
            {/each}
            {#if editable}
              <input class="tag-add" placeholder="+ Add tag" list="tag-suggest" bind:value={tagInput} onkeydown={onTagKey} onblur={addTag} spellcheck="false" />
              <datalist id="tag-suggest">{#each tagSuggestions as t}<option value={t}></option>{/each}</datalist>
            {/if}
            {#if note.reminder}
              <button class="prop-pill" class:warn={!note.reminderDone && note.reminder < Date.now()} onclick={(e) => editable && openPop('reminder', e)}>
                <Icon name="bell" size={13} /> {reminderLabel(note.reminder)}{note.reminderDone ? ' ✓' : ''}
              </button>
            {/if}
          </div>
        </div>

        <div bind:this={mountEl}></div>

        {#if kids.length}
          <div class="subpages">
            <h4><Icon name="subpage" size={14} /> Pages inside ({kids.length})</h4>
            {#each kids as k (k.id)}
              <button class="link-card" onclick={() => selectNote(k.id)}>
                <span>{k.icon || '📄'}</span>
                <span style="min-width:0;flex:1"><div class="lc-title">{displayTitle(k)}</div>{#if k.text}<div class="lc-snip">{snippet(k.text, [], 90)}</div>{/if}</span>
                <span class="muted" style="font-size:12px">{relTime(k.updatedAt)}</span>
              </button>
            {/each}
          </div>
        {/if}
        {#if backlinks.length}
          <div class="backlinks">
            <h4><Icon name="link" size={14} /> Linked from ({backlinks.length})</h4>
            {#each backlinks as b (b.id)}
              <button class="link-card" onclick={() => selectNote(b.id)}>
                <span>{b.icon || '📄'}</span>
                <span style="min-width:0;flex:1"><div class="lc-title">{displayTitle(b)}</div>{#if b.text}<div class="lc-snip">{snippet(b.text, queryTerms(note.title), 110)}</div>{/if}</span>
              </button>
            {/each}
          </div>
        {/if}
      </div>
    </div>
    <div class="ed-foot">
      <span>{words.toLocaleString()} word{words === 1 ? '' : 's'}</span>
      <span>Edited {relTime(note.updatedAt)}</span>
      <span>Created {new Date(note.createdAt).toLocaleDateString()}</span>
      <span class="spacer"></span>
      <span class="enc" title="Saved encrypted with AES-256-GCM"><Icon name="lock" size={12} /> Encrypted &amp; saved</span>
    </div>
  </div>

  {#if bubble && editor}
    <div class="bubble" style="left:{bubble.x}px;top:{bubble.y}px" role="toolbar" tabindex="-1" onmousedown={(e) => e.preventDefault()}>
      <button class="icon-btn" class:on={editor.isActive('bold')} title="Bold (Ctrl+B)" onclick={() => editor.chain().focus().toggleBold().run()}><Icon name="bold" size={16} /></button>
      <button class="icon-btn" class:on={editor.isActive('italic')} title="Italic (Ctrl+I)" onclick={() => editor.chain().focus().toggleItalic().run()}><Icon name="italic" size={16} /></button>
      <button class="icon-btn" class:on={editor.isActive('underline')} title="Underline (Ctrl+U)" onclick={() => editor.chain().focus().toggleUnderline().run()}><Icon name="underline" size={16} /></button>
      <button class="icon-btn" class:on={editor.isActive('strike')} title="Strikethrough" onclick={() => editor.chain().focus().toggleStrike().run()}><Icon name="strike" size={16} /></button>
      <button class="icon-btn" class:on={editor.isActive('highlight')} title="Highlight (Ctrl+Shift+H)" onclick={() => editor.chain().focus().toggleHighlight().run()}><Icon name="highlight" size={16} /></button>
      <button class="icon-btn" class:on={editor.isActive('code')} title="Inline code (Ctrl+E)" onclick={() => editor.chain().focus().toggleCode().run()}><Icon name="code" size={16} /></button>
      <span class="sep"></span>
      <button class="icon-btn" class:on={editor.isActive('heading', { level: 2 })} title="Heading" onclick={() => editor.chain().focus().toggleHeading({ level: 2 }).run()}><Icon name="h2" size={16} /></button>
      <button class="icon-btn" class:on={editor.isActive('link')} title="Link" onclick={setLink}><Icon name="link" size={16} /></button>
    </div>
  {/if}
{/if}

{#if pop}
  <Popover anchor={pop.anchor} onclose={() => (pop = null)}>
    {#if pop.kind === 'color'}
      <div class="swatches">
        {#each NOTE_COLORS as c}
          <button class="swatch" class:sel={note.color === c.id} data-color={c.id} title={c.name}
            onclick={() => { updateNote(note.id, { color: c.id }, { touch: false, delay: 0 }); pop = null; }}>
            {#if !c.id}<Icon name="close" size={14} />{/if}
          </button>
        {/each}
      </div>
    {:else if pop.kind === 'emoji'}
      <div class="emoji-grid">
        {#each EMOJIS as em}<button onclick={() => { updateNote(note.id, { icon: em }, { touch: false }); pop = null; }}>{em}</button>{/each}
      </div>
      {#if note.icon}<button class="btn small ghost wide" style="margin-top:6px" onclick={() => { updateNote(note.id, { icon: '' }, { touch: false }); pop = null; }}>Remove icon</button>{/if}
    {:else if pop.kind === 'reminder'}
      <div style="display:grid;gap:4px;width:250px">
        <div class="pm-group">Remind me</div>
        {#each quickTimes() as [label, d]}
          <button class="ctx-item" onclick={() => remind(d.getTime())}>{label}<span class="hint">{reminderLabel(d.getTime())}</span></button>
        {/each}
        <div class="date-row" style="padding:6px 2px">
          <input type="datetime-local" bind:value={customWhen} />
          <button class="btn small primary" onclick={() => { const t = new Date(customWhen).getTime(); if (t) remind(t); }}>Set</button>
        </div>
        {#if note.reminder}<button class="ctx-item danger" onclick={() => remind(null)}><Icon name="trash" size={15} /> Remove reminder</button>{/if}
        <div class="muted" style="font-size:11.5px;padding:4px 6px">Notifications appear while Journal is running (it can stay in the tray).</div>
      </div>
    {:else if pop.kind === 'template'}
      <div style="display:grid;gap:2px;min-width:220px">
        <div class="pm-group">New from template</div>
        {#each templates as t (t.id)}
          <button class="ctx-item" onclick={() => { pop = null; newFromTemplate(t.id); }}>{t.icon || '📄'} {displayTitle(t)}</button>
        {/each}
      </div>
    {/if}
  </Popover>
{/if}
