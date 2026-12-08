<script>
  let { size = 28 } = $props();
  const uid = Math.random().toString(36).slice(2, 8);
</script>

<svg width={size} height={size} viewBox="48 48 928 928" aria-label="Journal By Anshuman logo" role="img">
  <defs>
    <linearGradient id="bg{uid}" x1="0.08" y1="0.04" x2="0.94" y2="0.98">
      <stop offset="0" stop-color="#6D5BFF" />
      <stop offset="0.48" stop-color="#C43DDB" />
      <stop offset="1" stop-color="#FF7A45" />
    </linearGradient>
    <radialGradient id="gl{uid}" cx="0.22" cy="0.12" r="0.75">
      <stop offset="0" stop-color="#fff" stop-opacity="0.38" />
      <stop offset="1" stop-color="#fff" stop-opacity="0" />
    </radialGradient>
    <linearGradient id="ink{uid}" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#5B4BFF" />
      <stop offset="1" stop-color="#D23BC4" />
    </linearGradient>
    <linearGradient id="rb{uid}" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#FFC83D" />
      <stop offset="1" stop-color="#FF9A1F" />
    </linearGradient>
  </defs>
  <rect x="48" y="48" width="928" height="928" rx="228" fill="url(#bg{uid})" />
  <rect x="48" y="48" width="928" height="928" rx="228" fill="url(#gl{uid})" />
  <rect x="262" y="206" width="500" height="612" rx="64" fill="#fff" />
  <path d="M326 206c-35 0-64 29-64 64v484c0 35 29 64 64 64h22V206z" fill="#E2D9FF" />
  <path d="M598 206h92v196l-46-38-46 38z" fill="url(#rb{uid})" />
  <path d="M596 470v118c0 70-52 118-122 118s-116-44-118-104" fill="none" stroke="url(#ink{uid})" stroke-width="74" stroke-linecap="round" stroke-linejoin="round" />
</svg>
