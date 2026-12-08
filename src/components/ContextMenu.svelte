<script>
  import { tick } from 'svelte';
  import Icon from './Icon.svelte';
  import { app } from '../lib/store.svelte.js';

  let el = $state();
  let pos = $state({ x: 0, y: 0 });

  $effect(() => {
    const m = app.menu;
    if (!m) return;
    pos = { x: m.x, y: m.y };
    tick().then(() => {
      if (!el) return;
      const r = el.getBoundingClientRect();
      pos = {
        x: Math.min(m.x, window.innerWidth - r.width - 8),
        y: m.y + r.height > window.innerHeight - 8 ? Math.max(8, m.y - r.height) : m.y,
      };
    });
  });

  function close() {
    app.menu = null;
  }
  function run(item, e) {
    if (item.keepOpen) {
      const r = e.currentTarget.getBoundingClientRect();
      app.menu = null;
      tick().then(() => item.run({ clientX: r.right - 4, clientY: r.top, preventDefault() {}, stopPropagation() {} }));
      return;
    }
    close();
    item.run();
  }
</script>

<svelte:window onkeydown={(e) => app.menu && e.key === 'Escape' && close()} onblur={close} />

{#if app.menu}
  <div class="scrim" style="background:transparent;padding:0" role="presentation" onmousedown={close} oncontextmenu={(e) => (e.preventDefault(), close())}></div>
  <div class="ctx-menu" bind:this={el} style="left:{pos.x}px;top:{pos.y}px" role="menu">
    {#each app.menu.items as item}
      {#if item.sep}
        <div class="ctx-sep"></div>
      {:else}
        <button class="ctx-item" class:danger={item.danger} role="menuitem" onclick={(e) => run(item, e)}>
          {#if item.icon}<Icon name={item.icon} size={16} />{/if}
          {item.label}
          {#if item.hint}<span class="hint">{item.hint}</span>{/if}
          {#if item.keepOpen}<span class="hint"><Icon name="chevronRight" size={14} /></span>{/if}
        </button>
      {/if}
    {/each}
  </div>
{/if}
