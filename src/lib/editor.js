// TipTap editor setup: block editing, Markdown shortcuts, slash commands,
// [[wiki links]], task due dates, tables, code, math and encrypted attachments.
import { Editor, Extension, Node, InputRule, mergeAttributes } from '@tiptap/core';
import { PluginKey } from '@tiptap/pm/state';
import StarterKit from '@tiptap/starter-kit';
import { TaskList, TaskItem } from '@tiptap/extension-list';
import { Placeholder } from '@tiptap/extensions';
import { TableKit } from '@tiptap/extension-table';
import CodeBlockLowlight from '@tiptap/extension-code-block-lowlight';
import Image from '@tiptap/extension-image';
import Highlight from '@tiptap/extension-highlight';
import { Mathematics } from '@tiptap/extension-mathematics';
import Suggestion from '@tiptap/suggestion';
import { createLowlight, common } from 'lowlight';
import { icons } from './icons.js';
import { saveAttachment, attUrl, attIdFromUrl, api, errMsg } from './api.js';
import { escapeHtml, formatBytes, isoDate, friendlyDue } from './util.js';

const lowlight = createLowlight(common);

// ---------------------------------------------------------------------------
// Floating menu used by slash commands and [[ link suggestions

function createPopupRenderer() {
  let el = null;
  let items = [];
  let index = 0;
  let command = null;

  const render = () => {
    if (!el) return;
    if (!items.length) {
      el.innerHTML = '<div class="pm-empty">No results</div>';
      return;
    }
    let html = '';
    let lastGroup = null;
    items.forEach((it, i) => {
      if (it.group && it.group !== lastGroup) {
        html += `<div class="pm-group">${escapeHtml(it.group)}</div>`;
        lastGroup = it.group;
      }
      const icon = it.emoji
        ? `<span class="pm-emoji">${escapeHtml(it.emoji)}</span>`
        : `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${icons[it.icon || 'page'] || ''}</svg>`;
      html += `<button class="pm-item${i === index ? ' active' : ''}" data-i="${i}" type="button">
        <span class="pm-icon">${icon}</span>
        <span class="pm-text"><span class="pm-title">${escapeHtml(it.title)}</span>${it.desc ? `<span class="pm-desc">${escapeHtml(it.desc)}</span>` : ''}</span>
        ${it.hint ? `<kbd>${escapeHtml(it.hint)}</kbd>` : ''}
      </button>`;
    });
    el.innerHTML = html;
    el.querySelector('.pm-item.active')?.scrollIntoView({ block: 'nearest' });
  };

  const place = (rect) => {
    if (!el || !rect) return;
    const r = rect();
    if (!r) return;
    const h = el.offsetHeight || 320;
    const w = el.offsetWidth || 300;
    let top = r.bottom + 6;
    if (top + h > window.innerHeight - 8) top = Math.max(8, r.top - h - 6);
    const left = Math.min(Math.max(8, r.left), window.innerWidth - w - 8);
    el.style.top = `${top}px`;
    el.style.left = `${left}px`;
  };

  return {
    onStart(props) {
      el = document.createElement('div');
      el.className = 'popup-menu';
      el.addEventListener('mousedown', (e) => e.preventDefault());
      el.addEventListener('click', (e) => {
        const b = e.target.closest('.pm-item');
        if (b) command(items[+b.dataset.i]);
      });
      document.body.appendChild(el);
      items = props.items;
      index = 0;
      command = props.command;
      render();
      place(props.clientRect);
    },
    onUpdate(props) {
      items = props.items;
      command = props.command;
      index = Math.min(index, Math.max(0, items.length - 1));
      render();
      place(props.clientRect);
    },
    onKeyDown({ event }) {
      if (!el) return false;
      if (event.key === 'ArrowDown') {
        index = (index + 1) % Math.max(1, items.length);
        render();
        return true;
      }
      if (event.key === 'ArrowUp') {
        index = (index - 1 + items.length) % Math.max(1, items.length);
        render();
        return true;
      }
      if (event.key === 'Enter' || event.key === 'Tab') {
        if (items[index]) command(items[index]);
        return true;
      }
      if (event.key === 'Escape') {
        el.remove();
        el = null;
        return true;
      }
      return false;
    },
    onExit() {
      el?.remove();
      el = null;
    },
  };
}

// ---------------------------------------------------------------------------
// Small inline date picker for task due dates

function pickDate(anchorRect, initial) {
  return new Promise((resolve) => {
    const box = document.createElement('div');
    box.className = 'popup-menu date-pop';
    const today = isoDate();
    const tomorrow = isoDate(new Date(Date.now() + 86_400_000));
    const nextWeek = isoDate(new Date(Date.now() + 7 * 86_400_000));
    box.innerHTML = `
      <div class="pm-group">Due date</div>
      <button class="pm-item" data-v="${today}" type="button">Today</button>
      <button class="pm-item" data-v="${tomorrow}" type="button">Tomorrow</button>
      <button class="pm-item" data-v="${nextWeek}" type="button">In a week</button>
      <div class="date-row"><input type="date" value="${initial || today}"><button class="btn small primary" data-set type="button">Set</button></div>
      ${initial ? '<button class="pm-item danger" data-v="" type="button">Remove due date</button>' : ''}`;
    document.body.appendChild(box);
    const r = anchorRect;
    box.style.top = `${Math.min(r.bottom + 6, window.innerHeight - box.offsetHeight - 8)}px`;
    box.style.left = `${Math.min(r.left, window.innerWidth - box.offsetWidth - 8)}px`;
    const done = (v) => {
      box.remove();
      document.removeEventListener('mousedown', outside, true);
      document.removeEventListener('keydown', esc, true);
      resolve(v);
    };
    const outside = (e) => !box.contains(e.target) && done(undefined);
    const esc = (e) => e.key === 'Escape' && (e.preventDefault(), done(undefined));
    setTimeout(() => {
      document.addEventListener('mousedown', outside, true);
      document.addEventListener('keydown', esc, true);
    });
    box.addEventListener('click', (e) => {
      const b = e.target.closest('[data-v]');
      if (b) return done(b.dataset.v || null);
      if (e.target.closest('[data-set]')) done(box.querySelector('input').value || null);
    });
    box.querySelector('input').addEventListener('keydown', (e) => e.key === 'Enter' && done(e.target.value || null));
  });
}

// ---------------------------------------------------------------------------
// Extensions

const TaskItemDue = TaskItem.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      due: {
        default: null,
        parseHTML: (el) => el.getAttribute('data-due'),
        renderHTML: (attrs) => (attrs.due ? { 'data-due': attrs.due, 'data-due-label': friendlyDue(attrs.due), 'data-overdue': String(attrs.due < isoDate()) } : {}),
      },
    };
  },
});

function makeWikiLink(opts) {
  return Node.create({
    name: 'wikiLink',
    group: 'inline',
    inline: true,
    atom: true,
    selectable: true,
    addAttributes() {
      return {
        id: { default: null, parseHTML: (el) => el.getAttribute('data-id'), renderHTML: (a) => (a.id ? { 'data-id': a.id } : {}) },
        title: {
          default: '',
          parseHTML: (el) => el.getAttribute('data-title') || el.textContent || '',
          renderHTML: (a) => ({ 'data-title': a.title }),
        },
      };
    },
    parseHTML() {
      return [{ tag: 'a[data-type="wikilink"]' }];
    },
    renderHTML({ node, HTMLAttributes }) {
      return ['a', mergeAttributes(HTMLAttributes, { 'data-type': 'wikilink', class: 'wikilink' }), node.attrs.title || 'Untitled'];
    },
    renderText({ node }) {
      return `[[${node.attrs.title}]]`;
    },
    addNodeView() {
      return ({ node, getPos, editor }) => {
        const dom = document.createElement('a');
        dom.className = 'wikilink';
        dom.setAttribute('data-type', 'wikilink');
        dom.contentEditable = 'false';
        const paint = (n) => {
          const target = n.attrs.id ? opts.getNote(n.attrs.id) : null;
          dom.textContent = target ? target.title || 'Untitled' : n.attrs.title || 'Untitled';
          dom.classList.toggle('missing', !target);
          dom.title = target ? 'Click to open' : 'Click to create this note';
        };
        paint(node);
        dom.addEventListener('mousedown', (e) => e.preventDefault());
        dom.addEventListener('click', (e) => {
          e.preventDefault();
          const cur = typeof getPos === 'function' ? editor.state.doc.nodeAt(getPos()) : node;
          const id = opts.openLink(cur?.attrs || node.attrs);
          if (id && cur && cur.attrs.id !== id && editor.isEditable) {
            editor.chain().command(({ tr }) => {
              tr.setNodeMarkup(getPos(), undefined, { ...cur.attrs, id });
              return true;
            }).run();
          }
        });
        return {
          dom,
          update: (n) => {
            if (n.type.name !== 'wikiLink') return false;
            paint(n);
            return true;
          },
        };
      };
    },
    addInputRules() {
      return [
        new InputRule({
          find: /\[\[([^[\]]+)\]\]$/,
          handler: ({ state, range, match }) => {
            const title = match[1].trim();
            const target = opts.findByTitle(title);
            state.tr.replaceWith(range.from, range.to, this.type.create({ id: target?.id ?? null, title: target?.title || title }));
          },
        }),
      ];
    },
    addProseMirrorPlugins() {
      return [
        Suggestion({
          editor: this.editor,
          char: '[[',
          allowSpaces: true,
          pluginKey: new PluginKey('wikiSuggest'),
          items: ({ query }) => {
            const q = query.trim();
            const list = opts.searchNotes(q).slice(0, 8).map((n) => ({
              title: n.title || 'Untitled',
              emoji: n.icon || '',
              icon: 'page',
              note: n,
              group: 'Link to note',
            }));
            if (q && !list.some((i) => i.title.toLowerCase() === q.toLowerCase())) {
              list.push({ title: `Create “${q}”`, icon: 'plus', create: q, group: 'New' });
            }
            return list;
          },
          command: ({ editor, range, props }) => {
            let note = props.note;
            if (props.create) note = opts.createNote(props.create);
            if (!note) return;
            editor
              .chain()
              .focus()
              .deleteRange(range)
              .insertContent([{ type: 'wikiLink', attrs: { id: note.id, title: note.title || 'Untitled' } }, { type: 'text', text: ' ' }])
              .run();
          },
          render: createPopupRenderer,
        }),
      ];
    },
  });
}

function slashItems(opts) {
  const run = (fn) => ({ editor, range }) => fn(editor.chain().focus().deleteRange(range), editor);
  return [
    { group: 'Basic', title: 'Text', desc: 'Plain paragraph', icon: 'text', run: run((c) => c.setParagraph().run()) },
    { group: 'Basic', title: 'Heading 1', desc: 'Big section heading', icon: 'h1', hint: '#', run: run((c) => c.setHeading({ level: 1 }).run()) },
    { group: 'Basic', title: 'Heading 2', desc: 'Medium heading', icon: 'h2', hint: '##', run: run((c) => c.setHeading({ level: 2 }).run()) },
    { group: 'Basic', title: 'Heading 3', desc: 'Small heading', icon: 'h3', hint: '###', run: run((c) => c.setHeading({ level: 3 }).run()) },
    { group: 'Lists', title: 'Checklist', desc: 'Track tasks with checkboxes', icon: 'tasks', hint: '[]', keys: 'todo task check', run: run((c) => c.toggleTaskList().run()) },
    { group: 'Lists', title: 'Bulleted list', desc: 'Simple list', icon: 'bullets', hint: '-', run: run((c) => c.toggleBulletList().run()) },
    { group: 'Lists', title: 'Numbered list', desc: 'List with numbers', icon: 'numbers', hint: '1.', run: run((c) => c.toggleOrderedList().run()) },
    {
      group: 'Lists',
      title: 'Due date',
      desc: 'Set a due date on this task',
      icon: 'calendar',
      keys: 'date deadline',
      run: async ({ editor, range }) => {
        editor.chain().focus().deleteRange(range).run();
        if (!editor.isActive('taskItem')) editor.chain().focus().toggleTaskList().run();
        const coords = editor.view.coordsAtPos(editor.state.selection.from);
        const cur = editor.getAttributes('taskItem').due;
        const v = await pickDate({ left: coords.left, bottom: coords.bottom }, cur);
        if (v !== undefined) editor.chain().focus().updateAttributes('taskItem', { due: v }).run();
      },
    },
    { group: 'Blocks', title: 'Quote', desc: 'Callout a quote', icon: 'quote', hint: '>', run: run((c) => c.toggleBlockquote().run()) },
    { group: 'Blocks', title: 'Code block', desc: 'Code with syntax highlighting', icon: 'code', hint: '```', run: run((c) => c.toggleCodeBlock().run()) },
    { group: 'Blocks', title: 'Table', desc: '3 × 3 table', icon: 'table', run: run((c) => c.insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()) },
    { group: 'Blocks', title: 'Divider', desc: 'Horizontal line', icon: 'divider', hint: '---', run: run((c) => c.setHorizontalRule().run()) },
    {
      group: 'Blocks',
      title: 'Math block',
      desc: 'LaTeX formula',
      icon: 'math',
      keys: 'latex equation formula',
      run: async ({ editor, range }) => {
        editor.chain().focus().deleteRange(range).run();
        const latex = await opts.promptMath('');
        if (latex) editor.chain().focus().insertBlockMath({ latex }).run();
      },
    },
    {
      group: 'Blocks',
      title: 'Inline math',
      desc: 'Formula inside a line',
      icon: 'math',
      keys: 'latex',
      run: async ({ editor, range }) => {
        editor.chain().focus().deleteRange(range).run();
        const latex = await opts.promptMath('');
        if (latex) editor.chain().focus().insertInlineMath({ latex }).run();
      },
    },
    { group: 'Media', title: 'Image', desc: 'Upload an image', icon: 'image', keys: 'picture photo', run: run((c, ed) => (c.run(), opts.pickFiles(ed, 'image/*'))) },
    { group: 'Media', title: 'File', desc: 'Attach any file (encrypted)', icon: 'attach', keys: 'attachment upload pdf', run: run((c, ed) => (c.run(), opts.pickFiles(ed, ''))) },
    {
      group: 'Pages',
      title: 'Link to note',
      desc: 'Insert a [[link]]',
      icon: 'link',
      keys: 'wiki mention',
      run: run((c) => c.insertContent('[[').run()),
    },
    {
      group: 'Pages',
      title: 'Sub-page',
      desc: 'New page inside this one',
      icon: 'subpage',
      keys: 'child page notebook',
      run: run((c) => {
        const n = opts.createSubPage?.();
        if (n) c.insertContent([{ type: 'wikiLink', attrs: { id: n.id, title: n.title || 'Untitled' } }, { type: 'text', text: ' ' }]).run();
      }),
    },
    { group: 'Insert', title: 'Today’s date', desc: new Date().toLocaleDateString(), icon: 'today', keys: 'now time', run: run((c) => c.insertContent(new Date().toLocaleDateString(undefined, { dateStyle: 'long' }) + ' ').run()) },
  ];
}

function makeSlash(opts) {
  return Extension.create({
    name: 'slashCommands',
    addProseMirrorPlugins() {
      const all = slashItems(opts);
      return [
        Suggestion({
          editor: this.editor,
          char: '/',
          pluginKey: new PluginKey('slash'),
          allow: ({ state, range }) => {
            const $from = state.doc.resolve(range.from);
            return $from.parent.type.name !== 'codeBlock';
          },
          items: ({ query }) => {
            const q = query.toLowerCase().trim();
            if (!q) return all;
            return all.filter((i) => `${i.title} ${i.keys || ''} ${i.group}`.toLowerCase().includes(q));
          },
          command: ({ editor, range, props }) => props.run({ editor, range }),
          render: createPopupRenderer,
        }),
      ];
    },
  });
}

// ---------------------------------------------------------------------------
// Attachments

export async function insertFiles(editor, files, pos = null) {
  const nodes = [];
  for (const file of files) {
    if (file.size > 256 * 1024 * 1024) {
      opts_toast(`“${file.name}” is larger than 256 MB.`, 'error');
      continue;
    }
    try {
      const res = await saveAttachment(file);
      if ((res.mime || '').startsWith('image/')) {
        nodes.push({ type: 'image', attrs: { src: attUrl(res.id), alt: res.name, title: res.name } });
      } else {
        nodes.push({
          type: 'paragraph',
          content: [
            {
              type: 'text',
              text: `📎 ${res.name} (${formatBytes(res.size)})`,
              marks: [{ type: 'link', attrs: { href: attUrl(res.id) + `?name=${encodeURIComponent(res.name)}` } }],
            },
          ],
        });
      }
    } catch (e) {
      opts_toast(`Could not attach “${file.name}”: ${errMsg(e)}`, 'error');
    }
  }
  if (!nodes.length) return;
  const chain = editor.chain().focus();
  if (pos != null) chain.insertContentAt(pos, nodes).run();
  else chain.insertContent(nodes).run();
}

let opts_toast = () => {};

/** Removes remote images from pasted HTML (no network access, no tracking pixels). */
function cleanPastedHtml(html) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  doc.querySelectorAll('script,style,iframe,object,embed,link,meta,form,input,button,svg').forEach((el) => el.remove());
  doc.querySelectorAll('img').forEach((img) => {
    const src = img.getAttribute('src') || '';
    if (src.startsWith('data:image/') || attIdFromUrl(src)) return;
    if (/^https?:/i.test(src)) {
      const a = doc.createElement('a');
      a.href = src;
      a.textContent = img.getAttribute('alt') || '[image]';
      img.replaceWith(a);
    } else img.remove();
  });
  doc.querySelectorAll('*').forEach((el) => {
    for (const attr of [...el.attributes]) if (/^on/i.test(attr.name)) el.removeAttribute(attr.name);
  });
  return doc.body.innerHTML;
}

// ---------------------------------------------------------------------------

/**
 * Creates an editor.
 * opts: element, content, editable, spellcheck, placeholder, onUpdate(editor),
 *       getNote(id), findByTitle(title), searchNotes(q), createNote(title),
 *       openLink(attrs) -> id, createSubPage(), promptMath(latex), toast(msg, kind)
 */
export function createEditor(opts) {
  opts_toast = opts.toast || (() => {});
  const pickFiles = (editor, accept) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.multiple = true;
    if (accept) input.accept = accept;
    input.onchange = () => insertFiles(editor, [...input.files]);
    input.click();
  };
  const mathClick = (kind) => async (node, pos) => {
    const latex = await opts.promptMath(node.attrs.latex);
    if (latex == null) return;
    const ed = editorRef;
    if (!latex.trim()) ed.chain().setNodeSelection(pos).deleteSelection().run();
    else if (kind === 'block') ed.chain().setNodeSelection(pos).updateBlockMath({ latex }).run();
    else ed.chain().setNodeSelection(pos).updateInlineMath({ latex }).run();
  };

  let editorRef;
  const editor = new Editor({
    element: opts.element,
    content: opts.content || '',
    editable: opts.editable !== false,
    autofocus: false,
    extensions: [
      StarterKit.configure({
        codeBlock: false,
        link: {
          openOnClick: false,
          autolink: true,
          linkOnPaste: true,
          protocols: ['http', 'https', 'mailto'],
          HTMLAttributes: { rel: 'noopener noreferrer nofollow', target: null },
        },
      }),
      Placeholder.configure({
        placeholder: ({ node }) => {
          if (node.type.name === 'heading') return `Heading ${node.attrs.level}`;
          return opts.placeholder || 'Type “/” for commands or “[[” to link a note…';
        },
      }),
      TaskList,
      TaskItemDue.configure({ nested: true }),
      TableKit.configure({ table: { resizable: true, cellMinWidth: 60 } }),
      CodeBlockLowlight.configure({ lowlight, defaultLanguage: null }),
      Image.configure({ inline: false, allowBase64: true }),
      Highlight.configure({ multicolor: false }),
      Mathematics.configure({
        katexOptions: { throwOnError: false, trust: false, strict: 'ignore' },
        inlineOptions: { onClick: mathClick('inline') },
        blockOptions: { onClick: mathClick('block') },
      }),
      makeWikiLink(opts),
      makeSlash({ ...opts, pickFiles }),
    ],
    editorProps: {
      attributes: {
        class: 'prose',
        spellcheck: opts.spellcheck === false ? 'false' : 'true',
      },
      transformPastedHTML: cleanPastedHtml,
      handlePaste(view, event) {
        const files = [...(event.clipboardData?.files || [])];
        if (files.length && editorRef.isEditable) {
          event.preventDefault();
          insertFiles(editorRef, files);
          return true;
        }
        return false;
      },
      handleDrop(view, event, _slice, moved) {
        const files = [...(event.dataTransfer?.files || [])];
        if (!moved && files.length && editorRef.isEditable) {
          event.preventDefault();
          const pos = view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos;
          insertFiles(editorRef, files, pos ?? null);
          return true;
        }
        return false;
      },
      handleClickOn(view, pos, node, nodePos, event) {
        const a = event.target.closest?.('a[href]');
        if (!a || a.classList.contains('wikilink')) return false;
        const href = a.getAttribute('href');
        const att = attIdFromUrl(href);
        if (att) {
          if (event.ctrlKey || !editorRef.isEditable || event.detail === 2) {
            api.exportAttachment(att).then((p) => p && opts_toast('File saved', 'success')).catch((e) => opts_toast(errMsg(e), 'error'));
          }
          return true;
        }
        if (event.ctrlKey || !editorRef.isEditable) {
          api.openExternal(href).catch((e) => opts_toast(errMsg(e), 'error'));
          return true;
        }
        return false;
      },
    },
    onUpdate: ({ editor }) => opts.onUpdate?.(editor),
  });
  editorRef = editor;
  return editor;
}
