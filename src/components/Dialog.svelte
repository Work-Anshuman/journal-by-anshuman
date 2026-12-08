<script>
  import { tick } from 'svelte';
  import { app } from '../lib/store.svelte.js';

  let value = $state('');
  let input = $state();
  let okBtn = $state();

  $effect(() => {
    const d = app.dialog;
    if (!d) return;
    value = d.value || '';
    tick().then(() => (d.kind === 'prompt' ? (input?.focus(), input?.select()) : okBtn?.focus()));
  });

  function done(ok) {
    const d = app.dialog;
    if (!d) return;
    d.resolve(d.kind === 'prompt' ? (ok ? value : null) : ok);
  }
</script>

{#if app.dialog}
  <div class="scrim center" role="presentation" onmousedown={(e) => e.target === e.currentTarget && done(false)}>
    <div class="modal" role="dialog" aria-modal="true" tabindex="-1" onkeydown={(e) => e.key === 'Escape' && done(false)}>
      <form class="modal-body" onsubmit={(e) => (e.preventDefault(), done(true))}>
        <h3>{app.dialog.title}</h3>
        {#if app.dialog.message}<p>{app.dialog.message}</p>{/if}
        {#if app.dialog.kind === 'prompt'}
          {#if app.dialog.multiline}
            <textarea class="input" rows="4" bind:value bind:this={input} placeholder={app.dialog.placeholder} spellcheck="false" style="font-family:var(--font-mono)"
              onkeydown={(e) => e.key === 'Enter' && e.ctrlKey && (e.preventDefault(), done(true))}></textarea>
          {:else}
            <input class="input" type={app.dialog.password ? 'password' : 'text'} bind:value bind:this={input} placeholder={app.dialog.placeholder} />
          {/if}
        {/if}
      </form>
      <div class="modal-foot">
        <button class="btn" onclick={() => done(false)}>Cancel</button>
        <button class="btn {app.dialog.danger ? 'danger' : 'primary'}" bind:this={okBtn} onclick={() => done(true)}>{app.dialog.confirmLabel || 'OK'}</button>
      </div>
    </div>
  </div>
{/if}
