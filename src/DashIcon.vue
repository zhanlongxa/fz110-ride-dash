<script setup lang="ts">
withDefaults(defineProps<{ name: string; size?: number }>(), { size: 20 })

const paths: Record<string, string> = {
  swap: 'M3 7h17 M16 3l4 4-4 4 M21 17H4 M8 13l-4 4 4 4',
  settings:
    'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8 M9 2h6l1 3 3 1 3 5-2 2v3l-4 4h-3l-2 2-5-3-1-3-3-1V9l3-1 1-3z',

  dashboard: 'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
  tool: 'M14.7 6.3a5.5 5.5 0 0 0-7 7L3 18l3 3 4.7-4.7a5.5 5.5 0 0 0 7-7l-3 3-3-3z',
  bluetooth: 'M7 7l10 10-5 5V2l5 5L7 17',
  arrow: 'M5 12h14 M14 7l5 5-5 5',
  chevron: 'M9 5l7 7-7 7',
  down: 'M6 9l6 6 6-6',
  check: 'M5 12l4 4L19 6',
  help: 'M9.1 9a3 3 0 0 1 5.8 1c0 2-3 2-3 4 M12 17h.01 M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0',
  close: 'M6 6l12 12 M18 6 6 18',
  link: 'M10 13a5 5 0 0 0 7 .2l3-3a5 5 0 0 0-7-7l-2 2 M14 11a5 5 0 0 0-7-.2l-3 3a5 5 0 0 0 7 7l2-2',
  battery: 'M4 7h14v10H4z M21 10v4 M7 10v4 M10 10v4 M13 10v4',
  power: 'M13 2 4 14h7l-1 8 10-12h-7z',
  route:
    'M6 7a2 2 0 1 0 0-4 2 2 0 0 0 0 4 M18 21a2 2 0 1 0 0-4 2 2 0 0 0 0 4 M6 7v7a4 4 0 0 0 4 4h6 M8 5h6a4 4 0 0 1 4 4v8',
  gauge:
    'M4.2 18a9 9 0 1 1 15.6 0 M12 13l5-5 M12 14h.01 M4 13h2 M6 6l2 2 M12 3v3',
  clock: 'M12 7v5l3 2 M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0',
  chart: 'M3 3v18h18 M6 15l4-5 4 3 6-8',
  play: 'M8 5l11 7-11 7z',
  pause: 'M8 5v14 M16 5v14',
  sun: 'M12 2v2 M12 20v2 M2 12h2 M20 12h2 M5 5l1.5 1.5 M17.5 17.5 19 19 M5 19l1.5-1.5 M17.5 6.5 19 5 M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0',
  download: 'M12 3v12 M7 10l5 5 5-5 M4 16v5h16v-5',
  reset: 'M3 10a9 9 0 1 1 2 8 M3 4v6h6',
  flag: 'M5 22V3 M5 3c5-4 9 4 14 0v11c-5 4-9-4-14 0',
  trophy:
    'M8 3h8v7a4 4 0 0 1-8 0z M8 5H4v3a4 4 0 0 0 4 4 M16 5h4v3a4 4 0 0 1-4 4 M12 14v6 M8 21h8',
  bell: 'M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9 M10 21h4',
  info: 'M12 11v6 M12 7h.01 M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0',
  terminal: 'M4 7l5 5-5 5 M12 17h8',
  shield: 'M12 2l8 4v6c0 5-8 10-8 10S4 17 4 12V6z M8 12l3 3 5-6',
  chip: 'M6 6h12v12H6z M9 9h6v6H9z M9 2v4 M15 2v4 M9 18v4 M15 18v4 M2 9h4 M2 15h4 M18 9h4 M18 15h4',
}
</script>

<template>
  <svg
    :width="size"
    :height="size"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="1.7"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    <path :d="paths[name] || paths.dashboard" />
  </svg>
</template>
