<script>
  import Icon from './Icon.svelte';
  import { app, dismissToast } from '../lib/store.svelte.js';
</script>

<div class="toasts" aria-live="polite">
  {#each app.toasts as t (t.id)}
    <div class="toast {t.kind}">
      <span class="t-ic"><Icon name={t.kind === 'error' ? 'warning' : t.kind === 'success' ? 'check' : 'info'} size={18} /></span>
      <span class="t-msg">{t.message}</span>
      {#if t.action}
        <button class="btn small" onclick={() => (t.action.run(), dismissToast(t.id))}>{t.action.label}</button>
      {/if}
      <button class="icon-btn small" title="Dismiss" onclick={() => dismissToast(t.id)}><Icon name="close" size={14} /></button>
    </div>
  {/each}
</div>
