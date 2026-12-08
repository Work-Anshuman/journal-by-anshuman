<script>
  import { onMount } from 'svelte';
  import Icon from './Icon.svelte';
  import Logo from './Logo.svelte';
  import { app, setConfig, toast, lockNow, confirmDialog, dialog, flushSaves } from '../lib/store.svelte.js';
  import { api, errMsg } from '../lib/api.js';
  import { ACCENTS, passwordStrength } from '../lib/util.js';
  import { runImport, exportAll, backupNow } from '../lib/commands.js';

  const tabs = [
    { id: 'general', label: 'General', icon: 'settings' },
    { id: 'appearance', label: 'Appearance', icon: 'palette' },
    { id: 'security', label: 'Security', icon: 'shield' },
    { id: 'data', label: 'Import & backup', icon: 'folder' },
    { id: 'about', label: 'About', icon: 'info' },
  ];
  const c = $derived(app.config);
  let autostart = $state(false);
  let recording = $state(false);
  let pwOld = $state('');
  let pwNew = $state('');
  let pwNew2 = $state('');
  let pwBusy = $state(false);
  let helloEnabled = $state(!!app.info.helloEnabled);
  const strength = $derived(passwordStrength(pwNew));

  onMount(async () => {
    autostart = await api.getAutostart().catch(() => false);
    const info = await api.appInfo().catch(() => null);
    if (info) helloEnabled = info.helloEnabled;
  });

  function close() {
    app.settings = null;
  }

  async function toggleAutostart(e) {
    try {
      autostart = await api.setAutostart(e.currentTarget.checked);
    } catch (x) {
      toast(errMsg(x), 'error');
    }
  }

  function recordKey(e) {
    if (!recording) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.key === 'Escape') return (recording = false);
    if (e.key === 'Backspace' || e.key === 'Delete') {
      recording = false;
      return setConfig({ captureHotkey: '' });
    }
    let key = null;
    if (/^Key[A-Z]$/.test(e.code)) key = e.code.slice(3);
    else if (/^Digit\d$/.test(e.code)) key = e.code.slice(5);
    else if (/^F\d{1,2}$/.test(e.code)) key = e.code;
    else if (e.code === 'Space') key = 'Space';
    if (!key) return;
    const mods = [e.ctrlKey && 'Ctrl', e.altKey && 'Alt', e.shiftKey && 'Shift', e.metaKey && 'Super'].filter(Boolean);
    if (!mods.length && !/^F\d/.test(key)) return toast('Use at least one of Ctrl, Alt or Shift.', 'error');
    recording = false;
    setConfig({ captureHotkey: [...mods, key].join('+') }).then((ok) => ok && toast('Shortcut updated', 'success'));
  }

  async function changePassword(e) {
    e.preventDefault();
    if (pwNew.length < 8) return toast('Use at least 8 characters for the new password.', 'error');
    if (pwNew !== pwNew2) return toast('The new passwords don’t match.', 'error');
    pwBusy = true;
    try {
      await api.changePassword(pwOld, pwNew);
      pwOld = pwNew = pwNew2 = '';
      toast('Password changed. Your recovery key still works.', 'success');
    } catch (x) {
      toast(errMsg(x), 'error');
    } finally {
      pwBusy = false;
    }
  }

  async function askPassword(title) {
    return dialog({ kind: 'prompt', title, message: 'Enter your current password to continue.', password: true, confirmLabel: 'Continue', placeholder: 'Password' });
  }

  async function toggleHello() {
    try {
      if (helloEnabled) {
        await api.helloDisable();
        helloEnabled = false;
        toast('Windows Hello unlock is off');
      } else {
        const pw = await askPassword('Turn on Windows Hello');
        if (!pw) return;
        await api.helloEnable(pw);
        helloEnabled = true;
        toast('Windows Hello is on', 'success');
      }
      app.info = await api.appInfo();
    } catch (x) {
      const m = errMsg(x);
      if (m !== 'CANCELED') toast(m, 'error');
    }
  }

  async function newRecovery() {
    const pw = await askPassword('Create a new recovery key');
    if (!pw) return;
    try {
      const key = await api.newRecoveryKey(pw);
      await dialog({
        kind: 'confirm',
        title: 'Your new recovery key',
        message: `${key}\n\nWrite it down or save it somewhere safe. Your old recovery key no longer works.`,
        confirmLabel: 'Save as file…',
      }).then(async (save) => {
        if (save) await api.exportFile('Journal recovery key.txt', `Journal By Anshuman - Recovery key\r\n\r\n${key}\r\n\r\nCreated: ${new Date().toLocaleString()}\r\n`, 'txt');
      });
    } catch (x) {
      toast(errMsg(x), 'error');
    }
  }

  async function restore() {
    const ok = await confirmDialog(
      'Restore from a backup?',
      'Your current notes will be replaced by the backup. The current vault is kept aside in your data folder (vault.before-restore-…), so nothing is deleted. After restoring, unlock with the backup’s password.',
      'Choose backup…',
    );
    if (!ok) return;
    await flushSaves();
    try {
      const done = await api.backupRestore();
      if (done) location.reload();
    } catch (x) {
      toast(errMsg(x), 'error');
    }
  }

  const licenses = [
    ['Tauri', 'MIT / Apache-2.0'], ['Svelte', 'MIT'], ['TipTap & ProseMirror', 'MIT'], ['KaTeX', 'MIT'],
    ['highlight.js / lowlight', 'BSD-3-Clause / MIT'], ['marked', 'MIT'], ['Turndown', 'MIT'],
    ['RustCrypto (AES-GCM, Argon2, HKDF, SHA-2)', 'MIT / Apache-2.0'], ['x25519-dalek', 'BSD-3-Clause'],
    ['windows-rs', 'MIT / Apache-2.0'], ['serde', 'MIT / Apache-2.0'],
  ];
</script>

<svelte:window onkeydown={(e) => { if (recording) recordKey(e); else if (e.key === 'Escape' && !app.dialog) close(); }} />

<div class="scrim center" role="presentation" onmousedown={(e) => e.target === e.currentTarget && close()}>
  <div class="settings" role="dialog" aria-label="Settings">
    <nav>
      <h3>Settings</h3>
      {#each tabs as t}
        <button class="nav-item" class:active={app.settings === t.id} onclick={() => (app.settings = t.id)}><Icon name={t.icon} size={17} /> {t.label}</button>
      {/each}
    </nav>
    <div class="settings-main">
      <button class="icon-btn close-x" title="Close" onclick={close}><Icon name="close" size={16} /></button>

      {#if app.settings === 'general'}
        <h4>General</h4>
        <div class="set-card">
          <div class="set-row">
            <div class="sr-text"><div class="sr-title">Start with Windows</div><div class="sr-desc">Opens quietly in the tray when you sign in, so quick notes and reminders always work.</div></div>
            <span class="switch"><input type="checkbox" checked={autostart} onchange={toggleAutostart} /><span></span></span>
          </div>
          <div class="set-row">
            <div class="sr-text"><div class="sr-title">Keep running in the tray when closed</div><div class="sr-desc">The close button hides the window instead of quitting. Quit from the tray icon.</div></div>
            <span class="switch"><input type="checkbox" checked={c.closeToTray} onchange={(e) => setConfig({ closeToTray: e.currentTarget.checked })} /><span></span></span>
          </div>
          <div class="set-row">
            <div class="sr-text"><div class="sr-title">Quick note shortcut</div><div class="sr-desc">Works anywhere in Windows, even while Journal is locked. Captured notes are encrypted right away.</div></div>
            <button class="btn" class:primary={recording} onclick={() => (recording = !recording)}>{recording ? 'Press keys… (Esc to cancel)' : c.captureHotkey || 'Off'}</button>
          </div>
          <div class="set-row">
            <div class="sr-text"><div class="sr-title">Spell check</div><div class="sr-desc">Uses Windows’ built-in spell checker. Nothing is sent online.</div></div>
            <span class="switch"><input type="checkbox" checked={c.spellcheck} onchange={(e) => setConfig({ spellcheck: e.currentTarget.checked })} /><span></span></span>
          </div>
          <div class="set-row">
            <div class="sr-text"><div class="sr-title">Note layout</div></div>
            <div class="seg">
              <button class:on={c.listView !== 'grid'} onclick={() => setConfig({ listView: 'list' })}>List</button>
              <button class:on={c.listView === 'grid'} onclick={() => setConfig({ listView: 'grid' })}>Cards</button>
            </div>
          </div>
        </div>
      {:else if app.settings === 'appearance'}
        <h4>Appearance</h4>
        <div class="set-card">
          <div class="set-row">
            <div class="sr-text"><div class="sr-title">Theme</div></div>
            <div class="seg">
              {#each [['system', 'System'], ['light', 'Light'], ['dark', 'Dark']] as [v, l]}
                <button class:on={c.theme === v} onclick={() => setConfig({ theme: v })}>{l}</button>
              {/each}
            </div>
          </div>
          <div class="set-row">
            <div class="sr-text"><div class="sr-title">Accent color</div></div>
            <div class="accent-dots">
              {#each ACCENTS as a}
                <button class="accent-dot" class:sel={c.accent === a.id} style="background:{a.color}" title={a.name} onclick={() => setConfig({ accent: a.id })}></button>
              {/each}
            </div>
          </div>
          {#if app.info.win11}
            <div class="set-row">
              <div class="sr-text"><div class="sr-title">Mica window background</div><div class="sr-desc">The translucent Windows 11 material that picks up your desktop colors.</div></div>
              <span class="switch"><input type="checkbox" checked={c.mica} onchange={(e) => setConfig({ mica: e.currentTarget.checked })} /><span></span></span>
            </div>
          {/if}
        </div>
        <h4>Writing</h4>
        <div class="set-card">
          <div class="set-row">
            <div class="sr-text"><div class="sr-title">Font</div></div>
            <div class="seg">
              <button class:on={c.font === 'sans'} onclick={() => setConfig({ font: 'sans' })}>Sans</button>
              <button class:on={c.font === 'serif'} onclick={() => setConfig({ font: 'serif' })} style="font-family:var(--font-serif)">Serif</button>
              <button class:on={c.font === 'mono'} onclick={() => setConfig({ font: 'mono' })} style="font-family:var(--font-mono)">Mono</button>
            </div>
          </div>
          <div class="set-row">
            <div class="sr-text"><div class="sr-title">Text size</div><div class="sr-desc">{c.fontSize}px</div></div>
            <input type="range" min="12" max="24" value={c.fontSize} oninput={(e) => setConfig({ fontSize: +e.currentTarget.value })} style="accent-color:var(--accent);width:180px" />
          </div>
          <div class="set-row">
            <div class="sr-text"><div class="sr-title">Page width</div></div>
            <div class="seg">
              {#each [['narrow', 'Narrow'], ['normal', 'Normal'], ['wide', 'Wide'], ['full', 'Full']] as [v, l]}
                <button class:on={c.editorWidth === v} onclick={() => setConfig({ editorWidth: v })}>{l}</button>
              {/each}
            </div>
          </div>
        </div>
      {:else if app.settings === 'security'}
        <h4>Locking</h4>
        <div class="set-card">
          <div class="set-row">
            <div class="sr-text"><div class="sr-title">Lock automatically</div><div class="sr-desc">After this long without activity. Locking wipes decrypted notes from memory.</div></div>
            <select class="input" value={String(c.autoLockMinutes)} onchange={(e) => setConfig({ autoLockMinutes: +e.currentTarget.value })}>
              {#each [[1, '1 minute'], [5, '5 minutes'], [10, '10 minutes'], [15, '15 minutes'], [30, '30 minutes'], [60, '1 hour'], [240, '4 hours'], [0, 'Never']] as [v, l]}
                <option value={String(v)}>{l}</option>
              {/each}
            </select>
          </div>
          <div class="set-row">
            <div class="sr-text"><div class="sr-title">Lock when minimized</div></div>
            <span class="switch"><input type="checkbox" checked={c.lockOnMinimize} onchange={(e) => setConfig({ lockOnMinimize: e.currentTarget.checked })} /><span></span></span>
          </div>
          <div class="set-row">
            <div class="sr-text"><div class="sr-title">Windows Hello</div><div class="sr-desc">{app.helloAvailable ? 'Unlock with your face, fingerprint or PIN.' : 'Windows Hello is not set up on this PC. Set it up in Windows Settings → Accounts → Sign-in options.'}</div></div>
            <span class="switch"><input type="checkbox" checked={helloEnabled} disabled={!app.helloAvailable && !helloEnabled} onchange={toggleHello} /><span></span></span>
          </div>
          <div class="set-row">
            <div class="sr-text"><div class="sr-title">Lock now</div></div>
            <button class="btn" onclick={lockNow}><Icon name="lock" size={15} /> Lock</button>
          </div>
        </div>
        <h4>Password</h4>
        <form class="set-card" style="padding:16px;display:grid;gap:10px" onsubmit={changePassword}>
          <input class="input" type="password" placeholder="Current password" bind:value={pwOld} autocomplete="current-password" />
          <input class="input" type="password" placeholder="New password (8+ characters)" bind:value={pwNew} autocomplete="new-password" />
          <div class="strength" data-s={strength.score}><i></i><i></i><i></i><i></i></div>
          <input class="input" type="password" placeholder="Confirm new password" bind:value={pwNew2} autocomplete="new-password" />
          <div class="row"><span class="spacer"></span><button class="btn primary" disabled={pwBusy || !pwOld || !pwNew}>{pwBusy ? 'Changing…' : 'Change password'}</button></div>
        </form>
        <h4>Recovery key</h4>
        <div class="set-card">
          <div class="set-row">
            <div class="sr-text"><div class="sr-title">Create a new recovery key</div><div class="sr-desc">Use this if you lost your old one. The old key stops working.</div></div>
            <button class="btn" onclick={newRecovery}><Icon name="key" size={15} /> New key</button>
          </div>
        </div>
        <div class="muted" style="font-size:12.5px;line-height:1.6">
          <b>How your notes are protected:</b> each note and attachment is encrypted with AES-256-GCM using a random vault key.
          That key is locked with your password (Argon2id, 64 MB), your recovery key and, if enabled, a Windows Hello key kept in your PC’s secure key storage.
          Journal never connects to the internet and collects no data.
        </div>
      {:else if app.settings === 'data'}
        <h4>Import</h4>
        <div class="set-card">
          <div class="set-row">
            <div class="sr-text"><div class="sr-title">Markdown, Obsidian or Joplin folder</div><div class="sr-desc">Keeps folders as pages, [[links]], tags, checklists and images. For Joplin, use File → Export all → Markdown first.</div></div>
            <button class="btn" onclick={() => (close(), runImport('folder'))}><Icon name="upload" size={15} /> Choose folder</button>
          </div>
          <div class="set-row">
            <div class="sr-text"><div class="sr-title">Markdown or text files</div><div class="sr-desc">Pick one or more .md / .txt / .html files.</div></div>
            <button class="btn" onclick={() => (close(), runImport('files'))}><Icon name="upload" size={15} /> Choose files</button>
          </div>
          <div class="set-row">
            <div class="sr-text"><div class="sr-title">Google Keep</div><div class="sr-desc">Download your notes from takeout.google.com (Keep only), unzip, then choose the “Keep” folder. Colors, pins, labels, checklists and images are kept.</div></div>
            <button class="btn" onclick={() => (close(), runImport('keep'))}><Icon name="upload" size={15} /> Choose folder</button>
          </div>
          <div class="set-row">
            <div class="sr-text"><div class="sr-title">Microsoft OneNote / Sticky Notes, Notion, Amplenote</div><div class="sr-desc">Export from those apps as Markdown (Notion: Export → Markdown & CSV; Amplenote: Export → Markdown), then import the folder above.</div></div>
          </div>
        </div>
        <h4>Export</h4>
        <div class="set-card">
          <div class="set-row">
            <div class="sr-text"><div class="sr-title">Export all notes</div><div class="sr-desc">Readable, unencrypted copies with attachments, keeping your page structure.</div></div>
            <button class="btn" onclick={() => exportAll('md')}>Markdown</button>
            <button class="btn" onclick={() => exportAll('html')}>HTML</button>
          </div>
        </div>
        <h4>Backup</h4>
        <div class="set-card">
          <div class="set-row">
            <div class="sr-text"><div class="sr-title">Encrypted backup</div><div class="sr-desc">One .jbackup file with all notes and attachments, still encrypted with your password. Safe to keep on a USB drive or cloud folder.</div></div>
            <button class="btn primary" onclick={backupNow}><Icon name="shield" size={15} /> Back up now</button>
          </div>
          <div class="set-row">
            <div class="sr-text"><div class="sr-title">Restore from backup</div></div>
            <button class="btn" onclick={restore}><Icon name="undo" size={15} /> Restore…</button>
          </div>
          <div class="set-row">
            <div class="sr-text"><div class="sr-title">Data folder</div><div class="sr-desc" style="word-break:break-all">{app.info.dataDir}{app.info.portable ? ' (portable mode)' : ''}</div></div>
            <button class="btn" onclick={() => api.revealDataDir()}><Icon name="folder" size={15} /> Open</button>
          </div>
        </div>
      {:else if app.settings === 'about'}
        <div class="about-hero">
          <Logo size={72} />
          <div>
            <h2>Journal <span class="grad-text">By Anshuman</span></h2>
            <div class="muted">Version {app.info.version}{app.info.portable ? ' · Portable' : ''}</div>
          </div>
        </div>
        <div class="set-card">
          <div class="set-row"><div class="sr-text"><div class="sr-title">Private by design</div><div class="sr-desc">No accounts, no internet connection, no analytics. Your notes are encrypted on this PC and never leave it unless you export them.</div></div></div>
          <div class="set-row"><div class="sr-text"><div class="sr-title">License</div><div class="sr-desc">Open source under the MIT License · © 2026 Anshuman · <a href="https://github.com/Work-Anshuman/journal-by-anshuman" onclick={(e) => { e.preventDefault(); api.openExternal('https://github.com/Work-Anshuman/journal-by-anshuman'); }}>Source code on GitHub</a></div></div></div>
        </div>
        <h4>Open-source licenses</h4>
        <div class="set-card" style="padding:12px 16px">
          <div class="licenses">
            Journal is built with these open-source components, used under their licenses:<br />
            {#each licenses as [n, l], i}<span><b>{n}</b> ({l})</span>{i < licenses.length - 1 ? ' · ' : ''}{/each}
          </div>
        </div>
      {/if}
    </div>
  </div>
</div>
