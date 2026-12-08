// Small shared helpers.

export const NOTE_COLORS = [
  { id: '', name: 'Default' },
  { id: 'coral', name: 'Coral' },
  { id: 'peach', name: 'Peach' },
  { id: 'sand', name: 'Sand' },
  { id: 'mint', name: 'Mint' },
  { id: 'sage', name: 'Sage' },
  { id: 'fog', name: 'Fog' },
  { id: 'storm', name: 'Storm' },
  { id: 'dusk', name: 'Dusk' },
  { id: 'blossom', name: 'Blossom' },
  { id: 'clay', name: 'Clay' },
  { id: 'chalk', name: 'Chalk' },
];

export const ACCENTS = [
  { id: 'violet', name: 'Violet', color: '#7c5cff' },
  { id: 'blue', name: 'Blue', color: '#2f7cf6' },
  { id: 'teal', name: 'Teal', color: '#0ea5a4' },
  { id: 'green', name: 'Green', color: '#22a55b' },
  { id: 'orange', name: 'Orange', color: '#f2761d' },
  { id: 'pink', name: 'Pink', color: '#e6458f' },
  { id: 'red', name: 'Red', color: '#e5484d' },
];

export const EMOJIS = (
  '📝 📓 📔 📒 📕 📗 📘 📙 📚 📖 🗒️ 🗓️ 📅 📌 📍 📎 🔖 🏷️ 💡 ✨ ⭐ 🌟 🔥 ⚡ 🎯 🚀 ✅ ☑️ ❗ ❓ 💬 💭 🧠 🎨 🎵 🎬 📷 🖼️ ' +
  '💼 🏢 🏠 🏡 🛒 🍳 🍕 ☕ 🍎 🌱 🌿 🌸 🌻 🌙 ☀️ 🌈 ❄️ 🌊 ⛰️ 🏖️ ✈️ 🚗 🚲 🏃 🧘 💪 ❤️ 🧡 💛 💚 💙 💜 🖤 🤍 ' +
  '💰 💳 📈 📊 🧾 🔒 🔑 🛡️ ⚙️ 🛠️ 🧪 🔬 💻 🖥️ 📱 🎮 🧩 🎓 🏆 🎁 🎉 🐶 🐱 🦊 🐼 🦋 🌍 🗺️ 🧭 ⏰ ⏳ 📦 ✏️ 🖊️ 🗂️ 📁'
).split(' ');

export function uid() {
  return crypto.randomUUID();
}

export function escapeHtml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const parser = typeof DOMParser !== 'undefined' ? new DOMParser() : null;

/** Parses HTML into an inert document (scripts never run in DOMParser documents). */
export function parseHtml(html) {
  return parser.parseFromString(`<body>${html || ''}</body>`, 'text/html');
}

export function htmlToText(html) {
  if (!html) return '';
  const doc = parseHtml(html.replace(/<\/(p|h[1-6]|li|div|blockquote|pre|tr)>/gi, '</$1>\n'));
  return (doc.body.textContent || '').replace(/\n{3,}/g, '\n\n').trim();
}

export function textToHtml(text) {
  return String(text || '')
    .split(/\n/)
    .map((l) => `<p>${escapeHtml(l)}</p>`)
    .join('');
}

export function displayTitle(note) {
  return (note?.title || '').trim() || 'Untitled';
}

// ---- Dates -----------------------------------------------------------------

export function startOfDay(d = new Date()) {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  return x;
}

export function isoDate(d = new Date()) {
  const x = new Date(d);
  const m = String(x.getMonth() + 1).padStart(2, '0');
  const day = String(x.getDate()).padStart(2, '0');
  return `${x.getFullYear()}-${m}-${day}`;
}

export function parseIsoDate(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || '');
  return m ? new Date(+m[1], +m[2] - 1, +m[3]) : null;
}

const dayFmt = new Intl.DateTimeFormat(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
const shortFmt = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' });
const shortYearFmt = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
const timeFmt = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });

export function longDate(d) {
  return dayFmt.format(d);
}

export function shortDate(ts) {
  const d = new Date(ts);
  return d.getFullYear() === new Date().getFullYear() ? shortFmt.format(d) : shortYearFmt.format(d);
}

export function timeStr(ts) {
  return timeFmt.format(new Date(ts));
}

export function relTime(ts) {
  if (!ts) return '';
  const diff = Date.now() - ts;
  if (diff < 45_000) return 'just now';
  if (diff < 3_600_000) return `${Math.round(diff / 60_000)} min ago`;
  const d = new Date(ts);
  const today = startOfDay();
  if (d >= today) return timeStr(ts);
  const y = new Date(today);
  y.setDate(y.getDate() - 1);
  if (d >= y) return 'Yesterday';
  return shortDate(ts);
}

export function friendlyDue(iso) {
  const d = parseIsoDate(iso);
  if (!d) return iso || '';
  const t = startOfDay();
  const diff = Math.round((d - t) / 86_400_000);
  if (diff === 0) return 'Today';
  if (diff === 1) return 'Tomorrow';
  if (diff === -1) return 'Yesterday';
  if (diff > 1 && diff < 7) return new Intl.DateTimeFormat(undefined, { weekday: 'long' }).format(d);
  return shortDate(d.getTime());
}

export function reminderLabel(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  const t = startOfDay();
  const dd = startOfDay(d);
  const diff = Math.round((dd - t) / 86_400_000);
  const time = timeStr(ts);
  if (diff === 0) return `Today, ${time}`;
  if (diff === 1) return `Tomorrow, ${time}`;
  return `${shortDate(ts)}, ${time}`;
}

/** Value for <input type="datetime-local">. */
export function toLocalInput(ts) {
  const d = new Date(ts);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

// ---- Search -----------------------------------------------------------------

export function norm(s) {
  return String(s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '');
}

/** Scores a note for a query. Returns 0 when it does not match. */
export function scoreNote(note, terms) {
  if (!terms.length) return 1;
  const title = norm(note.title);
  const body = norm(note.text);
  const tags = norm((note.tags || []).join(' '));
  let score = 0;
  for (const t of terms) {
    if (title.includes(t)) score += title.startsWith(t) ? 12 : 8;
    else if (tags.includes(t)) score += 5;
    else if (body.includes(t)) score += 2;
    else return 0;
  }
  return score + Math.min(3, (note.updatedAt || 0) / 1e13);
}

export function queryTerms(q) {
  return norm(q).split(/\s+/).filter(Boolean);
}

export function snippet(text, terms, len = 140) {
  const t = String(text || '').replace(/\s+/g, ' ').trim();
  if (!terms.length) return t.slice(0, len);
  const n = norm(t);
  let i = -1;
  for (const term of terms) {
    i = n.indexOf(term);
    if (i >= 0) break;
  }
  if (i < 0) return t.slice(0, len);
  const start = Math.max(0, i - 40);
  return (start > 0 ? '…' : '') + t.slice(start, start + len);
}

/** Splits text into [{text, hit}] segments for highlighting search terms. */
export function highlightParts(text, terms) {
  if (!terms.length || !text) return [{ text, hit: false }];
  const n = norm(text);
  const marks = new Array(text.length).fill(false);
  for (const term of terms) {
    let i = n.indexOf(term);
    while (i >= 0 && term) {
      for (let k = i; k < i + term.length && k < marks.length; k++) marks[k] = true;
      i = n.indexOf(term, i + term.length);
    }
  }
  const parts = [];
  let cur = { text: '', hit: marks[0] };
  for (let i = 0; i < text.length; i++) {
    if (marks[i] !== cur.hit) {
      if (cur.text) parts.push(cur);
      cur = { text: '', hit: marks[i] };
    }
    cur.text += text[i];
  }
  if (cur.text) parts.push(cur);
  return parts;
}

export function debounce(fn, ms) {
  let t;
  const d = (...args) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...args), ms);
  };
  d.flush = (...args) => {
    clearTimeout(t);
    fn(...args);
  };
  d.cancel = () => clearTimeout(t);
  return d;
}

export function formatBytes(n) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

export function passwordStrength(pw) {
  if (!pw) return { score: 0, label: '' };
  let s = 0;
  if (pw.length >= 8) s++;
  if (pw.length >= 12) s++;
  if (pw.length >= 16) s++;
  if (/[a-z]/.test(pw) && /[A-Z]/.test(pw)) s++;
  if (/\d/.test(pw)) s++;
  if (/[^A-Za-z0-9]/.test(pw)) s++;
  if (/^(.)\1+$/.test(pw) || /^(password|12345678|qwerty)/i.test(pw)) s = 1;
  const score = Math.min(4, Math.max(1, Math.round((s / 6) * 4)));
  return { score, label: ['', 'Weak', 'Fair', 'Good', 'Strong'][score] };
}
