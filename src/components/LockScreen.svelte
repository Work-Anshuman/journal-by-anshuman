<script>
  import { onMount, tick } from 'svelte';
  import Icon from './Icon.svelte';
  import Logo from './Logo.svelte';
  import { api, errMsg } from '../lib/api.js';
  import { app, loadVault, toast } from '../lib/store.svelte.js';
  import { passwordStrength } from '../lib/util.js';

  // setup: welcome | password | recovery | hello ; locked: unlock | recover
  let mode = $state(app.phase === 'setup' ? 'welcome' : 'unlock');
  let pw = $state('');
  let pw2 = $state('');
  let show = $state(false);
  let busy = $state(false);
  let err = $state('');
  let recoveryKey = $state('');
  let saved = $state(false);
  let recInput = $state('');
  let inputEl = $state();
  let createdPw = '';

  const strength = $derived(passwordStrength(pw));

  async function focusInput() {
    await tick();
    inputEl?.focus();
  }

  // Offer Windows Hello automatically once per lock, when the user is at the window,
  // but not right after they locked it themselves.
  let helloTried = false;
  function autoHello() {
    if (mode !== 'unlock' || !app.info.helloEnabled || helloTried || busy || !document.hasFocus()) return;
    helloTried = true;
    hello();
  }

  onMount(() => {
    focusInput();
    const manual = sessionStorage.getItem('jba-manual-lock') === '1';
    sessionStorage.removeItem('jba-manual-lock');
    if (!manual) setTimeout(autoHello, 350);
    const onFocus = () => setTimeout(autoHello, 150);
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  });

  async function unlock(e) {
    e?.preventDefault();
    if (!pw || busy) return;
    busy = true;
    err = '';
    try {
      await api.unlockPassword(pw);
      pw = '';
      await loadVault();
    } catch (x) {
      err = errMsg(x);
      pw = '';
      focusInput();
    } finally {
      busy = false;
    }
  }

  async function hello() {
    if (busy) return;
    busy = true;
    err = '';
    try {
      await api.unlockHello();
      await loadVault();
    } catch (x) {
      const m = errMsg(x);
      if (m !== 'CANCELED') err = m;
      focusInput();
    } finally {
      busy = false;
    }
  }

  async function create(e) {
    e?.preventDefault();
    err = '';
    if (pw.length < 8) return (err = 'Use at least 8 characters.');
    if (pw !== pw2) return (err = 'The passwords don’t match.');
    busy = true;
    try {
      recoveryKey = await api.createVault(pw);
      createdPw = pw;
      pw = pw2 = '';
      mode = 'recovery';
    } catch (x) {
      err = errMsg(x);
    } finally {
      busy = false;
    }
  }

  async function copyKey() {
    try {
      await navigator.clipboard.writeText(recoveryKey);
      toast('Recovery key copied. Paste it somewhere safe, then clear your clipboard.', 'success');
    } catch {
      toast('Could not copy. Select the key and press Ctrl+C.', 'error');
    }
  }

  async function saveKey() {
    const text = `Journal By Anshuman - Recovery key\r\n\r\n${recoveryKey}\r\n\r\nCreated: ${new Date().toLocaleString()}\r\n\r\nKeep this file somewhere safe and private (for example a USB drive or printed copy).\r\nAnyone with this key can open your notes. If you forget your password,\r\nchoose "Forgot password?" on the lock screen and enter this key.\r\n`;
    try {
      const p = await api.exportFile('Journal recovery key.txt', text, 'txt');
      if (p) {
        saved = true;
        toast('Recovery key saved', 'success');
      }
    } catch (x) {
      toast(errMsg(x), 'error');
    }
  }

  async function afterRecovery() {
    if (app.helloAvailable) {
      mode = 'hello';
      return;
    }
    await finish();
  }

  async function enableHello() {
    busy = true;
    err = '';
    try {
      await api.helloEnable(createdPw);
      toast('Windows Hello is on', 'success');
      await finish();
    } catch (x) {
      const m = errMsg(x);
      err = m === 'CANCELED' ? 'Windows Hello was cancelled. You can turn it on later in Settings.' : m;
    } finally {
      busy = false;
    }
  }

  async function finish() {
    createdPw = '';
    recoveryKey = '';
    await loadVault();
  }

  async function recover(e) {
    e?.preventDefault();
    err = '';
    if (pw.length < 8) return (err = 'Use at least 8 characters for the new password.');
    if (pw !== pw2) return (err = 'The new passwords don’t match.');
    busy = true;
    try {
      await api.unlockRecovery(recInput, pw);
      recInput = pw = pw2 = '';
      await loadVault();
      toast('Your password was changed. Your recovery key still works.', 'success', null, 7000);
    } catch (x) {
      err = errMsg(x);
    } finally {
      busy = false;
    }
  }
</script>

<div class="lock-screen">
  <div class="lock-body">
    {#if mode === 'welcome'}
      <div class="lock-card wide">
        <div class="lock-logo"><Logo size={76} /></div>
        <h1>Welcome to <span class="grad-text">Journal</span></h1>
        <p class="lead">A fast, private home for your notes, tasks and ideas. Everything stays on this PC, encrypted with a password only you know.</p>
        <div class="features">
          <div class="feature"><span class="f-ic ic-all"><Icon name="shield" size={17} /></span><span><b>Encrypted vault</b><br />AES-256, never leaves your PC</span></div>
          <div class="feature"><span class="f-ic ic-graph"><Icon name="link" size={17} /></span><span><b>Linked notes</b><br />[[links]], backlinks and graph</span></div>
          <div class="feature"><span class="f-ic ic-tasks"><Icon name="tasks" size={17} /></span><span><b>Tasks & reminders</b><br />Due dates and notifications</span></div>
          <div class="feature"><span class="f-ic ic-today"><Icon name="sparkle" size={17} /></span><span><b>Quick capture</b><br />Ctrl+Alt+J from anywhere</span></div>
        </div>
        <button class="btn grad big wide" onclick={() => ((mode = 'password'), focusInput())}>Get started</button>
        <div class="steps"><i class="on"></i><i></i><i></i></div>
      </div>
    {:else if mode === 'password'}
      <form class="lock-card" onsubmit={create}>
        <div class="lock-logo"><Logo size={56} /></div>
        <h1>Create your password</h1>
        <p class="lead">This password encrypts your notes. Choose something long that you’ll remember. A short sentence works well.</p>
        <div class="pw-wrap">
          <input class="input big" type={show ? 'text' : 'password'} placeholder="Password" bind:value={pw} bind:this={inputEl} autocomplete="new-password" spellcheck="false" />
          <button type="button" class="icon-btn" title={show ? 'Hide' : 'Show'} onclick={() => (show = !show)}><Icon name={show ? 'eyeOff' : 'eye'} size={17} /></button>
        </div>
        <div class="strength" data-s={strength.score}><i></i><i></i><i></i><i></i></div>
        <input class="input big" type={show ? 'text' : 'password'} placeholder="Confirm password" bind:value={pw2} autocomplete="new-password" spellcheck="false" />
        <div class="lock-err">{err || (strength.label ? `Strength: ${strength.label}` : '')}</div>
        <button class="btn primary big wide" disabled={busy}>{busy ? 'Creating encrypted vault…' : 'Continue'}</button>
        <div class="steps"><i class="on"></i><i class="on"></i><i></i></div>
      </form>
    {:else if mode === 'recovery'}
      <div class="lock-card wide">
        <div class="lock-logo"><span class="nav-ic ic-rem" style="width:52px;height:52px;border-radius:14px"><Icon name="key" size={28} /></span></div>
        <h1>Save your recovery key</h1>
        <p class="lead">If you ever forget your password, this key is the <b>only</b> way back into your notes. Save it now; it won’t be shown again.</p>
        <div class="recovery-box">{recoveryKey}</div>
        <div class="row" style="justify-content:center">
          <button class="btn" onclick={saveKey}><Icon name="download" size={16} /> Save as file</button>
          <button class="btn" onclick={copyKey}><Icon name="copy" size={16} /> Copy</button>
        </div>
        <label class="check-row"><input type="checkbox" bind:checked={saved} /> I saved my recovery key somewhere safe (not on a sticky note on this PC 🙂)</label>
        <button class="btn primary big wide" disabled={!saved} onclick={afterRecovery}>Continue</button>
        <div class="steps"><i class="on"></i><i class="on"></i><i class="on"></i></div>
      </div>
    {:else if mode === 'hello'}
      <div class="lock-card">
        <div class="lock-logo"><span class="nav-ic ic-tpl" style="width:56px;height:56px;border-radius:16px"><Icon name="fingerprint" size={30} /></span></div>
        <h1>Unlock with Windows Hello?</h1>
        <p class="lead">Open Journal with your face, fingerprint or PIN instead of typing your password. Your password keeps working too.</p>
        <div class="lock-err">{err}</div>
        <button class="btn primary big wide" disabled={busy} onclick={enableHello}>{busy ? 'Waiting for Windows Hello…' : 'Turn on Windows Hello'}</button>
        <button class="btn ghost wide" disabled={busy} onclick={finish}>Not now</button>
      </div>
    {:else if mode === 'unlock'}
      <form class="lock-card" onsubmit={unlock}>
        <div class="lock-logo"><Logo size={64} /></div>
        <h1>Journal is locked</h1>
        <p class="lead">Enter your password to unlock your notes.</p>
        <div class="pw-wrap">
          <input class="input big" type={show ? 'text' : 'password'} placeholder="Password" bind:value={pw} bind:this={inputEl} autocomplete="current-password" spellcheck="false" disabled={busy} />
          <button type="button" class="icon-btn" title={show ? 'Hide' : 'Show'} onclick={() => (show = !show)}><Icon name={show ? 'eyeOff' : 'eye'} size={17} /></button>
        </div>
        <div class="lock-err">{err}</div>
        <button class="btn primary big wide" disabled={busy || !pw}>{busy ? 'Unlocking…' : 'Unlock'}</button>
        {#if app.info.helloEnabled}
          <button type="button" class="btn big wide" disabled={busy} onclick={hello}><Icon name="fingerprint" size={18} /> Use Windows Hello</button>
        {/if}
        <div class="row" style="justify-content:center">
          <button type="button" class="link-btn" onclick={() => ((mode = 'recover'), (err = ''), (pw = ''), focusInput())}>Forgot password?</button>
        </div>
      </form>
    {:else if mode === 'recover'}
      <form class="lock-card wide" onsubmit={recover}>
        <h1>Reset with recovery key</h1>
        <p class="lead">Enter the recovery key you saved when you created your vault, then choose a new password.</p>
        <textarea class="input" rows="3" placeholder="XXXX-XXXX-XXXX-…" bind:value={recInput} bind:this={inputEl} spellcheck="false" style="font-family:var(--font-mono)"></textarea>
        <input class="input big" type="password" placeholder="New password" bind:value={pw} autocomplete="new-password" />
        <input class="input big" type="password" placeholder="Confirm new password" bind:value={pw2} autocomplete="new-password" />
        <div class="lock-err">{err}</div>
        <button class="btn primary big wide" disabled={busy || !recInput}>{busy ? 'Checking…' : 'Reset password & unlock'}</button>
        <div class="row" style="justify-content:center">
          <button type="button" class="link-btn" onclick={() => ((mode = 'unlock'), (err = ''), (pw = pw2 = ''), focusInput())}>Back to sign in</button>
        </div>
      </form>
    {/if}
  </div>
</div>
