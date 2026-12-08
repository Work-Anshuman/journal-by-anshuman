<script>
  import { icons } from '../lib/icons.js';
  let { name, size = 18, stroke = 1.6, class: cls = '' } = $props();
</script>

<svg
  class="icon {cls}"
  width={size}
  height={size}
  viewBox="0 0 24 24"
  fill="none"
  stroke="currentColor"
  stroke-width={stroke}
  stroke-linecap="round"
  stroke-linejoin="round"
  aria-hidden="true">{@html icons[name] || ''}</svg>
