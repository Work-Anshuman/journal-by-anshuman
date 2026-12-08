// Markdown <-> editor HTML conversion for import and export.
import TurndownService from 'turndown';
import { marked } from 'marked';
import { escapeHtml, parseHtml } from './util.js';
import { attIdFromUrl } from './api.js';

// ---------------------------------------------------------------------------
// HTML -> Markdown

/**
 * @param {string} html  editor HTML
 * @param {object} ctx   { titleOf(id), attPath(id, name) -> relative path or null }
 */
export function htmlToMarkdown(html, ctx = {}) {
  const td = new TurndownService({
    headingStyle: 'atx',
    codeBlockStyle: 'fenced',
    bulletListMarker: '-',
    emDelimiter: '*',
    hr: '---',
  });

  td.addRule('wikilink', {
    filter: (n) => n.nodeName === 'A' && n.getAttribute('data-type') === 'wikilink',
    replacement: (_c, n) => `[[${ctx.titleOf?.(n.getAttribute('data-id')) || n.getAttribute('data-title') || n.textContent}]]`,
  });
  td.addRule('inlineMath', {
    filter: (n) => n.nodeName === 'SPAN' && n.getAttribute('data-type') === 'inline-math',
    replacement: (_c, n) => `$${n.getAttribute('data-latex') || ''}$`,
  });
  td.addRule('blockMath', {
    filter: (n) => n.nodeName === 'DIV' && n.getAttribute('data-type') === 'block-math',
    replacement: (_c, n) => `\n\n$$\n${n.getAttribute('data-latex') || ''}\n$$\n\n`,
  });
  td.addRule('highlight', { filter: ['mark'], replacement: (c) => `==${c}==` });
  td.addRule('strike', { filter: ['s', 'del', 'strike'], replacement: (c) => `~~${c}~~` });
  td.addRule('underline', { filter: ['u'], replacement: (c) => `<u>${c}</u>` });
  td.addRule('taskItem', {
    filter: (n) => n.nodeName === 'LI' && n.getAttribute('data-type') === 'taskItem',
    replacement: (content, n) => {
      const checked = n.getAttribute('data-checked') === 'true';
      const due = n.getAttribute('data-due');
      const body = content.replace(/^\n+/, '').replace(/\n+$/, '').replace(/\n/gm, '\n  ');
      return `- [${checked ? 'x' : ' '}] ${body}${due ? ` 📅 ${due}` : ''}\n`;
    },
  });
  td.addRule('taskLabel', { filter: (n) => n.nodeName === 'LABEL' && n.parentNode?.getAttribute?.('data-type') === 'taskItem', replacement: () => '' });
  td.addRule('image', {
    filter: 'img',
    replacement: (_c, n) => {
      const src = n.getAttribute('src') || '';
      const alt = (n.getAttribute('alt') || '').replace(/[[\]]/g, '');
      const id = attIdFromUrl(src);
      const path = id ? ctx.attPath?.(id, alt || 'image.png') : src;
      return path ? `![${alt}](${encodeURI(path)})` : '';
    },
  });
  td.addRule('attachmentLink', {
    filter: (n) => n.nodeName === 'A' && !!attIdFromUrl(n.getAttribute('href') || ''),
    replacement: (content, n) => {
      const href = n.getAttribute('href');
      const id = attIdFromUrl(href);
      const name = new URLSearchParams(href.split('?')[1] || '').get('name') || content;
      const path = ctx.attPath?.(id, name);
      return path ? `[${content}](${encodeURI(path)})` : content;
    },
  });
  td.addRule('table', {
    filter: 'table',
    replacement: (_c, table) => {
      const rows = [...table.querySelectorAll('tr')].map((tr) =>
        [...tr.children].map((cell) => td.turndown(cell.innerHTML).replace(/\n+/g, ' ').replace(/\|/g, '\\|').trim()),
      );
      if (!rows.length) return '';
      const cols = Math.max(...rows.map((r) => r.length));
      const pad = (r) => [...r, ...Array(cols - r.length).fill('')];
      const out = [`| ${pad(rows[0]).join(' | ')} |`, `| ${Array(cols).fill('---').join(' | ')} |`];
      for (const r of rows.slice(1)) out.push(`| ${pad(r).join(' | ')} |`);
      return `\n\n${out.join('\n')}\n\n`;
    },
  });
  td.addRule('codeBlockLang', {
    filter: (n) => n.nodeName === 'PRE' && n.firstChild?.nodeName === 'CODE',
    replacement: (_c, n) => {
      const code = n.firstChild;
      const lang = (code.getAttribute('class') || '').match(/language-(\S+)/)?.[1] || '';
      return `\n\n\`\`\`${lang}\n${code.textContent.replace(/\n$/, '')}\n\`\`\`\n\n`;
    },
  });
  return td.turndown(html || '').trim() + '\n';
}

// ---------------------------------------------------------------------------
// Markdown -> editor HTML

const FRONT_MATTER = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/;

/** Parses simple YAML front matter (title, tags, created). */
export function splitFrontMatter(md) {
  const m = FRONT_MATTER.exec(md);
  if (!m) return { meta: {}, body: md };
  const meta = {};
  let key = null;
  for (const line of m[1].split(/\r?\n/)) {
    const kv = /^([A-Za-z_][\w-]*):\s*(.*)$/.exec(line);
    if (kv) {
      key = kv[1].toLowerCase();
      let v = kv[2].trim();
      if (v.startsWith('[') && v.endsWith(']')) {
        meta[key] = v.slice(1, -1).split(',').map((s) => s.trim().replace(/^["']|["']$/g, '')).filter(Boolean);
      } else meta[key] = v.replace(/^["']|["']$/g, '');
    } else if (key && /^\s*-\s+/.test(line)) {
      if (!Array.isArray(meta[key])) meta[key] = meta[key] ? [meta[key]] : [];
      meta[key].push(line.replace(/^\s*-\s+/, '').trim().replace(/^["']|["']$/g, ''));
    }
  }
  return { meta, body: md.slice(m[0].length) };
}

/**
 * Converts Markdown to editor HTML.
 * ctx: { resolveImage(path) -> url|null (sync, pre-resolved) }
 * Wiki links become <a data-type="wikilink" data-title="..."> (ids resolved later).
 */
export function markdownToHtml(md, ctx = {}) {
  let src = md.replace(/\r\n/g, '\n');

  // Protect code so math / wiki-link rewriting does not touch it.
  const stash = [];
  const keep = (s) => `\u0000${stash.push(s) - 1}\u0000`;
  src = src.replace(/```[\s\S]*?```|~~~[\s\S]*?~~~/g, keep).replace(/`[^`\n]+`/g, keep);

  // Block math $$...$$ and inline $...$
  src = src.replace(/\$\$([\s\S]+?)\$\$/g, (_m, tex) => keep(`<div data-type="block-math" data-latex="${escapeHtml(tex.trim())}"></div>`));
  src = src.replace(/(^|[^\\$\w])\$([^\s$][^$\n]*?[^\s$\\]|[^\s$])\$(?![\w$])/g, (_m, pre, tex) => pre + keep(`<span data-type="inline-math" data-latex="${escapeHtml(tex)}"></span>`));

  // Obsidian embeds ![[file.png]] and wiki links [[Note|alias]]
  src = src.replace(/!\[\[([^\]|]+)(?:\|[^\]]*)?\]\]/g, (_m, name) => {
    const url = ctx.resolveImage?.(name.trim());
    return url ? keep(`<img src="${escapeHtml(url)}" alt="${escapeHtml(name.trim())}">`) : `[[${name}]]`;
  });
  src = src.replace(/\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|[^\]]*)?\]\]/g, (_m, name) =>
    keep(`<a data-type="wikilink" data-title="${escapeHtml(name.trim())}">${escapeHtml(name.trim())}</a>`),
  );
  // ==highlight==
  src = src.replace(/==([^=\n]+)==/g, (_m, t) => `<mark>${t}</mark>`);

  src = src.replace(/\u0000(\d+)\u0000/g, (_m, i) => stash[+i]);
  // Second pass for nested stashes inside restored blocks.
  src = src.replace(/\u0000(\d+)\u0000/g, (_m, i) => stash[+i]);

  const renderer = new marked.Renderer();
  const html = marked.parse(src, { gfm: true, breaks: false, async: false, renderer });
  return toEditorHtml(html, ctx);
}

/** Converts generic HTML (from Markdown or HTML files) into what the editor expects. */
export function toEditorHtml(html, ctx = {}) {
  const doc = parseHtml(html);
  doc.querySelectorAll('script,style,iframe,frame,frameset,object,embed,link,meta,base,form,button,svg,template').forEach((el) => el.remove());
  doc.querySelectorAll('*').forEach((el) => {
    for (const attr of [...el.attributes]) if (/^on/i.test(attr.name) || attr.name === 'style') el.removeAttribute(attr.name);
  });

  // GFM task lists -> TipTap task lists
  doc.querySelectorAll('li').forEach((li) => {
    const box = li.querySelector(':scope > input[type="checkbox"], :scope > p > input[type="checkbox"]');
    if (!box) return;
    const checked = box.hasAttribute('checked');
    box.remove();
    let inner = li.innerHTML.trim();
    let due = null;
    inner = inner.replace(/\s*📅\s*(\d{4}-\d{2}-\d{2})/, (_m, d) => ((due = d), ''));
    if (!/^<p>/i.test(inner)) inner = `<p>${inner}</p>`;
    li.setAttribute('data-type', 'taskItem');
    li.setAttribute('data-checked', String(checked));
    if (due) li.setAttribute('data-due', due);
    li.innerHTML = `<label><input type="checkbox"${checked ? ' checked="checked"' : ''}><span></span></label><div>${inner}</div>`;
    const list = li.parentElement;
    if (list && [...list.children].every((c) => c.getAttribute('data-type') === 'taskItem' || c.querySelector(':scope > input[type="checkbox"]'))) {
      list.setAttribute('data-type', 'taskList');
    }
  });
  doc.querySelectorAll('ul').forEach((ul) => {
    const items = [...ul.children];
    if (items.length && items.every((c) => c.getAttribute('data-type') === 'taskItem')) ul.setAttribute('data-type', 'taskList');
  });

  // Images: resolve relative paths; drop remote images (no network access).
  doc.querySelectorAll('img').forEach((img) => {
    const src = img.getAttribute('src') || '';
    if (attIdFromUrl(src) || src.startsWith('data:image/')) return;
    let decoded = src;
    try {
      decoded = decodeURI(src);
    } catch {}
    const url = /^https?:/i.test(src) ? null : ctx.resolveImage?.(decoded);
    if (url) img.setAttribute('src', url);
    else {
      const a = doc.createElement('a');
      if (/^https?:/i.test(src)) a.setAttribute('href', src);
      a.textContent = img.getAttribute('alt') || src || '[image]';
      img.replaceWith(a);
    }
  });
  // Local file links -> attachments if resolvable.
  doc.querySelectorAll('a[href]').forEach((a) => {
    const href = a.getAttribute('href');
    if (/^(https?:|mailto:)/i.test(href) || attIdFromUrl(href) || a.getAttribute('data-type') === 'wikilink') return;
    let decoded = href;
    try {
      decoded = decodeURI(href);
    } catch {}
    const url = ctx.resolveFile?.(decoded);
    if (url) a.setAttribute('href', url);
    else if (/\.(md|markdown)$/i.test(decoded)) {
      const title = decoded.split('/').pop().replace(/\.(md|markdown)$/i, '');
      a.setAttribute('data-type', 'wikilink');
      a.setAttribute('data-title', title);
      a.removeAttribute('href');
    } else a.removeAttribute('href');
  });
  return doc.body.innerHTML;
}

/** Extracts inline #tags from Markdown text (outside code). */
export function inlineTags(md) {
  const out = new Set();
  const clean = md.replace(/```[\s\S]*?```/g, '').replace(/`[^`]*`/g, '');
  for (const m of clean.matchAll(/(?:^|\s)#([\p{L}\p{N}_/-]{2,40})/gu)) {
    if (!/^\d+$/.test(m[1])) out.add(m[1].toLowerCase());
  }
  return [...out];
}
