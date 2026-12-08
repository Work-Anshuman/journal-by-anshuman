<script>
  import { tick } from 'svelte';
  let { anchor, onclose, children, width = null } = $props();
  let el = $state();
  let pos = $state({ x: -9999, y: -9999 });

  $effect(() => {
    const a = anchor;
    tick().then(() => {
      if (!el || !a) return;
      const r = el.getBoundingClientRect();
      let x = a.left;
      let y = a.bottom + 6;
      if (x + r.width > window.innerWidth - 8) x = Math.max(8, a.right - r.width);
      if (y + r.height > window.innerHeight - 8) y = Math.max(8, a.top - r.height - 6);
      pos = { x, y };
    });
  });
</script>

<svelte:window onkeydown={(e) => e.key === 'Escape' && onclose()} onblur={onclose} />
<div class="scrim" style="background:transparent;padding:0" role="presentation" onmousedown={onclose}></div>
<div class="popover" bind:this={el} style="left:{pos.x}px;top:{pos.y}px;{width ? `width:${width}px` : ''}" role="dialog">
  {@render children()}
</div>
