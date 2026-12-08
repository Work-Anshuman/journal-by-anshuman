// Import (Markdown / Obsidian / Joplin / Google Keep) and export (Markdown / HTML / PDF).
import { api, attUrl, attIdFromUrl, errMsg } from './api.js';
import { app, makeNote, analyzeHtml, saveMany, toast } from './store.svelte.js';
import { markdownToHtml, splitFrontMatter, inlineTags, htmlToMarkdown, toEditorHtml } from './markdown.js';
import { escapeHtml, textToHtml, displayTitle, parseHtml } from './util.js';

const posix = {
  dirname: (p) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : ''),
  basename: (p) => p.split('/').pop(),
  join(...parts) {
    const out = [];
    for (const seg of parts.join('/').split('/')) {
      if (!seg || seg === '.') continue;
      if (seg === '..') out.pop();
      else out.push(seg);
    }
    return out.join('/');
  },
};

const IMAGE_RE = /\.(png|jpe?g|gif|webp|bmp|svg|avif)$/i;
const NOTE_RE = /\.(md|markdown|txt)$/i;

// ---------------------------------------------------------------------------
// Import

export async function importNotes(mode, onProgress = () => {}) {
  let picked;
  try {
    picked = await api.importPick(mode === 'keep' ? 'folder' : mode);
  } catch (e) {
    toast(errMsg(e), 'error');
    return;
  }
  if (!picked) return;
  try {
    const files = picked.files;
    const isKeep = mode === 'keep' || (files.some((f) => f.rel.endsWith('.json') && /"textContent"|"listContent"/.test(f.text || '')) && !files.some((f) => NOTE_RE.test(f.rel)));
    const result = isKeep ? await importKeep(picked, onProgress) : await importMarkdown(picked, onProgress);
    if (!result.length) {
      toast('No notes were found in that location.', 'info');
      return;
    }
    toast(`Imported ${result.length} note${result.length === 1 ? '' : 's'}`, 'success');
  } catch (e) {
    toast(`Import failed: ${errMsg(e)}`, 'error');
  } finally {
    api.importEnd().catch(() => {});
  }
}

/** Imports referenced local files as encrypted attachments; returns Map(rel -> url). */
async function importReferencedFiles(rels, onProgress) {
  const map = new Map();
  let i = 0;
  for (const rel of rels) {
    onProgress(`Encrypting attachments… ${++i}/${rels.size}`);
    try {
      const res = await api.importAttachment(rel);
      if (res) map.set(rel, attUrl(res.id) + (IMAGE_RE.test(rel) ? '' : `?name=${encodeURIComponent(res.name)}`));
    } catch {}
  }
  return map;
}

function finalize(created, rootTitle, rootIcon) {
  // Resolve [[wiki links]] by title among imported and existing notes.
  const byTitle = new Map();
  for (const n of Object.values(app.notes)) if (!n.trashedAt) byTitle.set(n.title.trim().toLowerCase(), n.id);
  for (const n of created) byTitle.set(n.title.trim().toLowerCase(), n.id);
  for (const n of created) {
    if (!n.html.includes('wikilink')) continue;
    const doc = parseHtml(n.html);
    doc.querySelectorAll('a[data-type="wikilink"]').forEach((a) => {
      const id = byTitle.get((a.getAttribute('data-title') || a.textContent).trim().toLowerCase());
      if (id) a.setAttribute('data-id', id);
      a.classList.add('wikilink');
    });
    n.html = doc.body.innerHTML;
  }
  for (const n of created) Object.assign(n, analyzeHtml(n.html));
  return created;
}

async function commit(created, onProgress) {
  onProgress('Saving…');
  await saveMany(created);
  for (const n of created) app.notes[n.id] = n;
}

async function importMarkdown(picked, onProgress) {
  const files = picked.files;
  const byRel = new Map(files.map((f) => [f.rel.toLowerCase(), f.rel]));
  const byName = new Map();
  for (const f of files) {
    const k = posix.basename(f.rel).toLowerCase();
    if (!byName.has(k)) byName.set(k, f.rel);
  }
  const noteFiles = files.filter((f) => f.text != null && NOTE_RE.test(f.rel));
  const htmlFiles = files.filter((f) => f.text != null && /\.html?$/i.test(f.rel));
  const all = [...noteFiles, ...htmlFiles];
  if (!all.length) return [];

  const resolveRel = (fromRel, ref) => {
    if (!ref || /^[a-z]+:/i.test(ref)) return null;
    const clean = ref.split('#')[0].split('?')[0];
    const direct = posix.join(posix.dirname(fromRel), clean);
    return byRel.get(direct.toLowerCase()) || byRel.get(clean.toLowerCase()) || byName.get(posix.basename(clean).toLowerCase()) || null;
  };

  // Collect referenced local files.
  const wanted = new Set();
  const refRe = /!\[\[([^\]|]+)|!?\[[^\]]*\]\(<?([^)\s>]+)>?(?:\s+"[^"]*")?\)|<img[^>]+src=["']([^"']+)["']/g;
  for (const f of all) {
    for (const m of f.text.matchAll(refRe)) {
      let ref = m[1] || m[2] || m[3];
      try {
        ref = decodeURI(ref);
      } catch {}
      const rel = resolveRel(f.rel, ref);
      if (rel && !NOTE_RE.test(rel)) wanted.add(rel);
    }
  }
  const urls = await importReferencedFiles(wanted, onProgress);

  const now = Date.now();
  const root = makeNote({ title: picked.name || 'Imported notes', icon: '📥', html: `<p>Imported on ${new Date().toLocaleString()}.</p>`, createdAt: now, updatedAt: now });
  const created = [root];
  const folders = new Map([['', root.id]]);
  const folderFor = (dir) => {
    if (folders.has(dir)) return folders.get(dir);
    const parent = folderFor(posix.dirname(dir));
    const f = makeNote({ title: posix.basename(dir), icon: '📁', parentId: parent, createdAt: now, updatedAt: now });
    created.push(f);
    folders.set(dir, f.id);
    return f.id;
  };

  let i = 0;
  for (const f of all) {
    onProgress(`Converting notes… ${++i}/${all.length}`);
    const ctx = {
      resolveImage: (ref) => {
        const rel = resolveRel(f.rel, ref);
        return rel ? urls.get(rel) || null : null;
      },
      resolveFile: (ref) => {
        const rel = resolveRel(f.rel, ref);
        return rel ? urls.get(rel) || null : null;
      },
    };
    let title = posix.basename(f.rel).replace(/\.[^.]+$/, '');
    let html;
    let tags = [];
    let createdAt = f.modified || now;
    if (/\.html?$/i.test(f.rel)) {
      const doc = parseHtml(f.text);
      title = doc.querySelector('title')?.textContent?.trim() || title;
      html = toEditorHtml(doc.body.innerHTML, ctx);
    } else {
      const { meta, body } = splitFrontMatter(f.text);
      if (meta.title) title = String(meta.title);
      tags = [...new Set([...(Array.isArray(meta.tags) ? meta.tags : meta.tags ? String(meta.tags).split(/[,\s]+/) : []), ...inlineTags(body)])]
        .map((t) => String(t).replace(/^#/, '').toLowerCase())
        .filter(Boolean)
        .slice(0, 20);
      const c = Date.parse(meta.created || meta.date || '');
      if (!Number.isNaN(c)) createdAt = c;
      html = /\.txt$/i.test(f.rel) ? textToHtml(body) : markdownToHtml(body, ctx);
    }
    created.push(
      makeNote({ title, html, tags, parentId: folderFor(posix.dirname(f.rel)), createdAt, updatedAt: f.modified || now }),
    );
  }
  finalize(created);
  await commit(created, onProgress);
  return created.filter((n) => n !== root);
}

const KEEP_COLORS = {
  RED: 'coral', ORANGE: 'peach', YELLOW: 'sand', GREEN: 'mint', TEAL: 'sage', BLUE: 'fog',
  CERULEAN: 'storm', DARK_BLUE: 'storm', PURPLE: 'dusk', PINK: 'blossom', BROWN: 'clay', GRAY: 'chalk',
};

async function importKeep(picked, onProgress) {
  const notesJson = [];
  for (const f of picked.files) {
    if (!f.rel.toLowerCase().endsWith('.json') || f.text == null) continue;
    try {
      const j = JSON.parse(f.text);
      if (j && ('textContent' in j || 'listContent' in j) && !j.isTrashed) notesJson.push({ f, j });
    } catch {}
  }
  if (!notesJson.length) return [];
  const wanted = new Set();
  const byName = new Map(picked.files.map((f) => [posix.basename(f.rel).toLowerCase(), f.rel]));
  for (const { f, j } of notesJson) {
    for (const a of j.attachments || []) {
      const rel = byName.get(String(a.filePath || '').toLowerCase()) || posix.join(posix.dirname(f.rel), a.filePath || '');
      if (rel) wanted.add(rel);
    }
  }
  const urls = await importReferencedFiles(wanted, onProgress);
  const now = Date.now();
  const root = makeNote({ title: 'Google Keep', icon: '💡', html: `<p>Imported from Google Keep on ${new Date().toLocaleString()}.</p>`, createdAt: now, updatedAt: now });
  const created = [root];
  for (const { f, j } of notesJson) {
    let html = '';
    if (j.textContent) html += textToHtml(j.textContent);
    if (Array.isArray(j.listContent) && j.listContent.length) {
      html += '<ul data-type="taskList">' +
        j.listContent
          .map((it) => `<li data-type="taskItem" data-checked="${!!it.isChecked}"><label><input type="checkbox"${it.isChecked ? ' checked="checked"' : ''}><span></span></label><div><p>${escapeHtml(it.text || '')}</p></div></li>`)
          .join('') + '</ul>';
    }
    for (const a of j.attachments || []) {
      const rel = byName.get(String(a.filePath || '').toLowerCase()) || posix.join(posix.dirname(f.rel), a.filePath || '');
      const url = urls.get(rel);
      if (url && /^image\//.test(a.mimetype || '') ) html += `<img src="${escapeHtml(url)}" alt="${escapeHtml(a.filePath || '')}">`;
      else if (url) html += `<p><a href="${escapeHtml(url)}">📎 ${escapeHtml(a.filePath || 'attachment')}</a></p>`;
    }
    for (const an of j.annotations || []) {
      if (an.url && /^https?:/i.test(an.url)) html += `<p><a href="${escapeHtml(an.url)}">${escapeHtml(an.title || an.url)}</a></p>`;
    }
    const created_ = j.createdTimestampUsec ? Math.round(j.createdTimestampUsec / 1000) : f.modified || now;
    const edited = j.userEditedTimestampUsec ? Math.round(j.userEditedTimestampUsec / 1000) : created_;
    created.push(
      makeNote({
        title: j.title || '',
        html: html || '<p></p>',
        color: KEEP_COLORS[j.color] || '',
        pinned: !!j.isPinned,
        archived: !!j.isArchived,
        tags: (j.labels || []).map((l) => String(l.name || '').toLowerCase()).filter(Boolean),
        parentId: root.id,
        createdAt: created_,
        updatedAt: edited,
      }),
    );
  }
  finalize(created);
  await commit(created, onProgress);
  return created.filter((n) => n !== root);
}

// ---------------------------------------------------------------------------
// Export

const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i;
/** Mirrors the Rust file-name sanitizer so relative links in exports match. */
export function safeName(s) {
  let out = String(s || '').replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').trim().replace(/[. ]+$/, '');
  if (!out || out === '.' || out === '..') out = 'Untitled';
  if (RESERVED.test(out)) out = `_${out}`;
  return [...out].slice(0, 120).join('');
}

function pathFor(note, selection, used) {
  const parts = [];
  let cur = note;
  const seen = new Set();
  while (cur && cur.parentId && selection.has(cur.parentId) && !seen.has(cur.parentId)) {
    seen.add(cur.parentId);
    cur = app.notes[cur.parentId];
    parts.unshift(safeName(displayTitle(cur)));
  }
  let base = safeName(displayTitle(note));
  const dir = parts.join('/');
  let key = `${dir}/${base}`.toLowerCase();
  let i = 2;
  while (used.has(key)) {
    base = `${safeName(displayTitle(note))} (${i++})`;
    key = `${dir}/${base}`.toLowerCase();
  }
  used.add(key);
  return { dir, base };
}

/**
 * Exports notes to a folder the user picks.
 * format: 'md' | 'html'
 */
export async function exportNotes(notes, format = 'md', folderName = 'Journal export') {
  const selection = new Set(notes.map((n) => n.id));
  const used = new Set();
  const files = [];
  const attachments = new Map();
  const attName = (id, name) => {
    if (!attachments.has(id)) attachments.set(id, `attachments/${id.slice(0, 8)}-${safeName(name || 'file')}`);
    return attachments.get(id);
  };
  for (const n of notes) {
    const { dir, base } = pathFor(n, selection, used);
    const depth = dir ? dir.split('/').length : 0;
    const up = '../'.repeat(depth);
    const ctx = {
      titleOf: (id) => (app.notes[id] ? displayTitle(app.notes[id]) : null),
      attPath: (id, name) => up + attName(id, name),
    };
    if (format === 'md') {
      const fm = ['---', `title: ${JSON.stringify(displayTitle(n))}`];
      if (n.tags?.length) fm.push(`tags: [${n.tags.map((t) => JSON.stringify(t)).join(', ')}]`);
      fm.push(`created: ${new Date(n.createdAt).toISOString()}`, `updated: ${new Date(n.updatedAt).toISOString()}`, '---', '');
      files.push({ path: `${dir ? dir + '/' : ''}${base}.md`, content: fm.join('\n') + htmlToMarkdown(n.html, ctx) });
    } else {
      files.push({ path: `${dir ? dir + '/' : ''}${base}.html`, content: standaloneHtml(n, ctx) });
    }
  }
  try {
    const where = await api.exportToFolder(
      folderName,
      files,
      [...attachments.entries()].map(([id, path]) => ({ id, path })),
    );
    if (where) toast(`Exported ${notes.length} note${notes.length === 1 ? '' : 's'}`, 'success');
  } catch (e) {
    toast(`Export failed: ${errMsg(e)}`, 'error');
  }
}

function rewriteForExport(html, ctx) {
  const doc = parseHtml(html);
  doc.querySelectorAll('img[src]').forEach((img) => {
    const id = attIdFromUrl(img.getAttribute('src'));
    if (id) img.setAttribute('src', encodeURI(ctx.attPath(id, img.getAttribute('alt') || 'image.png')));
  });
  doc.querySelectorAll('a[href]').forEach((a) => {
    const href = a.getAttribute('href');
    const id = attIdFromUrl(href);
    if (id) {
      const name = new URLSearchParams(href.split('?')[1] || '').get('name') || a.textContent;
      a.setAttribute('href', encodeURI(ctx.attPath(id, name)));
    }
  });
  doc.querySelectorAll('a[data-type="wikilink"]').forEach((a) => {
    const t = ctx.titleOf(a.getAttribute('data-id'));
    if (t) a.textContent = t;
  });
  doc.querySelectorAll('[data-type="inline-math"],[data-type="block-math"]').forEach((el) => {
    el.textContent = el.getAttribute('data-type') === 'block-math' ? `$$${el.getAttribute('data-latex')}$$` : `$${el.getAttribute('data-latex')}$`;
  });
  return doc.body.innerHTML;
}

function standaloneHtml(n, ctx) {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(displayTitle(n))}</title>
<style>
body{font:16px/1.65 "Segoe UI Variable Text","Segoe UI",system-ui,sans-serif;max-width:760px;margin:40px auto;padding:0 20px;color:#1f1f24}
h1,h2,h3{line-height:1.25}img{max-width:100%;border-radius:8px}pre{background:#f4f2f8;padding:12px 14px;border-radius:8px;overflow:auto}
code{font-family:"Cascadia Code",Consolas,monospace;font-size:.92em}blockquote{border-left:3px solid #7c5cff;margin:0;padding:4px 16px;color:#555}
table{border-collapse:collapse}td,th{border:1px solid #ddd;padding:6px 10px}ul[data-type=taskList]{list-style:none;padding-left:4px}
ul[data-type=taskList] li{display:flex;gap:8px}ul[data-type=taskList] li>label{flex:none}mark{background:#ffe58f}
.wikilink{color:#6a4cff;text-decoration:none;border-bottom:1px dashed}.meta{color:#888;font-size:13px}
</style></head><body>
<h1>${escapeHtml((n.icon ? n.icon + ' ' : '') + displayTitle(n))}</h1>
<p class="meta">${escapeHtml(new Date(n.updatedAt).toLocaleString())}${n.tags?.length ? ' · ' + n.tags.map((t) => '#' + escapeHtml(t)).join(' ') : ''}</p>
${rewriteForExport(n.html, ctx)}
</body></html>`;
}

/** Prints a note (Windows' print dialog offers "Save as PDF"). */
export function printNote(n) {
  const host = document.getElementById('print-root');
  if (!host) return;
  const doc = parseHtml(toEditorHtml(n.html));
  doc.querySelectorAll('[data-type="inline-math"],[data-type="block-math"]').forEach((el) => {
    el.textContent = el.getAttribute('data-type') === 'block-math' ? `$$${el.getAttribute('data-latex')}$$` : `$${el.getAttribute('data-latex')}$`;
  });
  host.innerHTML = '';
  const h = document.createElement('h1');
  h.textContent = (n.icon ? n.icon + ' ' : '') + displayTitle(n);
  host.appendChild(h);
  const body = document.createElement('div');
  body.className = 'prose';
  body.innerHTML = doc.body.innerHTML;
  host.appendChild(body);
  setTimeout(() => {
    window.print();
    host.innerHTML = '';
  }, 50);
}
