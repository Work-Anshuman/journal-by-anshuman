// Notes created on first launch: a short tour plus a few templates.

const task = (text, checked = false, due = null) =>
  `<li data-type="taskItem" data-checked="${checked}"${due ? ` data-due="${due}"` : ''}><label><input type="checkbox"${checked ? ' checked="checked"' : ''}><span></span></label><div><p>${text}</p></div></li>`;
const tasks = (...items) => `<ul data-type="taskList">${items.map((t) => task(t)).join('')}</ul>`;

export function seedNotes(makeNote, analyze) {
  const now = Date.now();
  const welcome = makeNote({ title: 'Welcome to Journal', icon: '👋', pinned: true, color: '', createdAt: now, updatedAt: now });
  const shortcuts = makeNote({ title: 'Keyboard shortcuts', icon: '⌨️', parentId: welcome.id, createdAt: now - 1, updatedAt: now - 1 });

  welcome.html = [
    '<h1>Your private notebook ✨</h1>',
    '<p>Everything you write here is <strong>encrypted on this PC</strong> with your password. Nothing is ever sent anywhere.</p>',
    '<h2>Try these</h2>',
    tasks(
      'Type <code>/</code> on an empty line to add headings, checklists, tables, code, math and more',
      'Type <code>[[</code> to link to another note, like this one: ' +
        `<a data-type="wikilink" data-id="${shortcuts.id}" data-title="Keyboard shortcuts" class="wikilink">Keyboard shortcuts</a>`,
      'Press <strong>Ctrl+K</strong> to search everything or run a command',
      'Press <strong>Ctrl+D</strong> to open today’s daily note',
      'Press <strong>Ctrl+Alt+J</strong> anywhere in Windows to capture a quick note',
      'Paste or drag an image straight into a note',
    ),
    '<h2>Organize your way</h2>',
    '<ul><li><p><strong>Pages inside pages</strong>: drag notes onto each other in the sidebar, like notebooks.</p></li>' +
      '<li><p><strong>Tags, pins and colors</strong>: use the toolbar at the top of every note.</p></li>' +
      '<li><p><strong>Cards view</strong>: switch the list to colorful cards with the grid button.</p></li>' +
      '<li><p><strong>Graph</strong>: see how your linked notes connect.</p></li>' +
      '<li><p><strong>Tasks</strong>: every checkbox from every note, with due dates, in one place.</p></li></ul>',
    '<blockquote><p>Tip: keep your <strong>recovery key</strong> somewhere safe. Without your password or recovery key, nobody can open these notes, not even the developer.</p></blockquote>',
  ].join('');

  shortcuts.html = [
    '<h2>Everywhere</h2>',
    '<table><tbody>' +
      [
        ['Ctrl+N', 'New note'],
        ['Ctrl+K', 'Search & commands'],
        ['Ctrl+Shift+F', 'Search in list'],
        ['Ctrl+D', 'Today’s daily note'],
        ['Ctrl+L', 'Lock now'],
        ['Ctrl+\\', 'Show or hide the sidebar'],
        ['Ctrl+Shift+T', 'Tasks'],
        ['Ctrl+Shift+G', 'Graph'],
        ['Ctrl+,', 'Settings'],
        ['Alt+← / Alt+→', 'Back / forward'],
        ['Ctrl+Alt+J', 'Quick note from anywhere in Windows'],
      ]
        .map(([k, v]) => `<tr><td><p><code>${k}</code></p></td><td><p>${v}</p></td></tr>`)
        .join('') +
      '</tbody></table>',
    '<h2>While writing</h2>',
    '<ul>' +
      [
        '<code>#</code> + space for a heading, <code>##</code> for a smaller one',
        '<code>-</code> + space for a list, <code>1.</code> for a numbered list, <code>[]</code> for a checkbox',
        '<code>&gt;</code> + space for a quote, <code>```</code> for a code block',
        '<code>$$x^2$$</code> for inline math, <code>$$$E=mc^2$$$</code> for a math block',
        '<strong>Ctrl+B</strong>, <strong>Ctrl+I</strong>, <strong>Ctrl+U</strong>, <strong>Ctrl+Shift+H</strong> to highlight',
      ]
        .map((t) => `<li><p>${t}</p></li>`)
        .join('') +
      '</ul>',
  ].join('');

  const tpl = (title, icon, html, color = '') =>
    makeNote({ title, icon, html, color, isTemplate: true, createdAt: now - 10, updatedAt: now - 10 });

  const templates = [
    tpl(
      'Daily note',
      '☀️',
      '<h2>🎯 Top 3 today</h2>' + tasks('', '', '') + '<h2>📝 Notes</h2><p></p><h2>🙏 Grateful for</h2><p></p>',
      'sand',
    ),
    tpl(
      'Meeting notes',
      '🗓️',
      '<p><strong>Date:</strong> {{date}} · <strong>Time:</strong> {{time}}</p><p><strong>Attendees:</strong> </p>' +
        '<h2>Agenda</h2><ol><li><p></p></li></ol><h2>Notes</h2><p></p><h2>Action items</h2>' +
        tasks(''),
      'fog',
    ),
    tpl(
      'Project plan',
      '🚀',
      '<h2>Goal</h2><p></p><h2>Why it matters</h2><p></p><h2>Milestones</h2>' +
        tasks('', '') +
        '<h2>Resources</h2><ul><li><p></p></li></ul>',
      'mint',
    ),
    tpl('To-do list', '✅', tasks('', '', ''), 'blossom'),
  ];

  const all = [welcome, shortcuts, ...templates];
  for (const n of all) Object.assign(n, analyze(n.html));
  return all;
}
