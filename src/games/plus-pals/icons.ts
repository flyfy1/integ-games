/** Plus Pals button icons: original inline SVG, drawn chunky and round so they read at a glance. 24 × 24, currentColor. */
const S = 'fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"';
const F = 'fill="currentColor" stroke="none"';
const ICONS = {
  play: `<path ${F} d="M8.2 4.6c-1-.6-2.2.1-2.2 1.3v12.2c0 1.2 1.2 1.9 2.2 1.3l10.3-6.1c1-.6 1-2 0-2.6z"/>`,
  next: `<path ${S} d="M4.5 12h14M13 6l6 6-6 6"/>`,
  back: `<path ${S} d="M19.5 12h-14M11 6l-6 6 6 6"/>`,
  home: `<path ${S} d="M4 11.5 12 4.5l8 7M6.5 10v9h11v-9"/><path ${F} d="M10.3 19v-4.2h3.4V19z"/>`,
  map: `<path ${S} d="M4 6.5 9 4.5l6 2 5-2v13l-5 2-6-2-5 2z"/><path ${S} d="M9 4.5v13M15 6.5v13" stroke-width="2"/>`,
  book: `<path ${S} d="M5 5.5c0-.8.7-1.5 1.5-1.5H19v14H6.5c-.8 0-1.5.7-1.5 1.5z"/><path ${S} d="M5 19.5c0 .8.7 1.5 1.5 1.5H19"/><path ${F} d="m12 7.3 1.1 2.2 2.4.4-1.7 1.7.4 2.4-2.2-1.1-2.2 1.1.4-2.4-1.7-1.7 2.4-.4z"/>`,
  sun: `<circle ${F} cx="12" cy="12" r="4.6"/><path ${S} d="M12 2.8v2M12 19.2v2M2.8 12h2M19.2 12h2M5.5 5.5l1.4 1.4M17.1 17.1l1.4 1.4M5.5 18.5l1.4-1.4M17.1 6.9l1.4-1.4"/>`,
  loop: `<path ${S} d="M8.3 9.3C6 7.2 3 8.8 3 12s3 4.8 5.3 2.7L15.7 9.3C18 7.2 21 8.8 21 12s-3 4.8-5.3 2.7"/>`,
  versus: `<circle ${F} cx="7" cy="13" r="4.6"/><circle ${F} cx="17" cy="13" r="4.6" opacity=".55"/><path ${S} d="m10.5 4 1.5 2.4L13.5 4" stroke-width="2.2"/>`,
  gear: `<path ${S} d="M12 3.2l1.3 2.3 2.6-.5.8 2.5 2.5.9-.6 2.6L20.5 13l-1.9 1.9.6 2.6-2.5.9-.8 2.5-2.6-.5L12 22.7l-1.3-2.3-2.6.5-.8-2.5-2.5-.9.6-2.6L3.5 13l1.9-2 -.6-2.6 2.5-.9.8-2.5 2.6.5z" transform="translate(0 -1)"/><circle ${S} cx="12" cy="12" r="2.8"/>`,
  undo: `<path ${S} d="M8.5 5 4.5 9l4 4"/><path ${S} d="M5 9h8.5a5.5 5.5 0 0 1 0 11H9"/>`,
  hint: `<path ${S} d="M8.5 14.5a6 6 0 1 1 7 0c-.6.5-1 1.2-1 2v.5h-5v-.5c0-.8-.4-1.5-1-2z"/><path ${S} d="M10 20.5h4"/>`,
  restart: `<path ${S} d="M19.5 12a7.5 7.5 0 1 1-2.4-5.5"/><path ${S} d="M19.8 3.8v4.4h-4.4"/>`,
  scissors: `<circle ${S} cx="6.5" cy="7" r="2.6"/><circle ${S} cx="6.5" cy="17" r="2.6"/><path ${S} d="M8.7 8.5 20 16.5M8.7 15.5 20 7.5"/>`,
  star: `<path ${F} d="m12 2.6 2.8 5.8 6.3.9-4.6 4.4 1.1 6.3L12 17l-5.6 3 1.1-6.3L2.9 9.3l6.3-.9z"/>`,
  lock: `<rect ${F} x="5" y="10.5" width="14" height="10" rx="3"/><path ${S} d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5"/>`,
  flame: `<path ${F} d="M12 2.5c.6 3.4 5.5 5.6 5.5 10.8a5.5 5.5 0 0 1-11 0c0-2.2 1-3.6 2.2-4.8.3 1.5 1 2.3 1.8 2.7C10 8.5 10.4 5 12 2.5z"/>`,
  check: `<path ${S} d="m5 12.5 4.5 4.5L19 7.5" stroke-width="3.2"/>`,
  close: `<path ${S} d="M6 6l12 12M18 6 6 18" stroke-width="3"/>`,
  share: `<path ${S} d="M12 15V4M8 7.5l4-4 4 4M5 12.5V19a1.5 1.5 0 0 0 1.5 1.5h11A1.5 1.5 0 0 0 19 19v-6.5"/>`,
  voice: `<path ${F} d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z"/><path ${S} d="M15.5 9a4.5 4.5 0 0 1 0 6M18 6.5a8 8 0 0 1 0 11" stroke-width="2.2"/>`,
  dots: `<circle ${F} cx="6.5" cy="9" r="2.2"/><circle ${F} cx="12" cy="9" r="2.2"/><circle ${F} cx="17.5" cy="9" r="2.2"/><circle ${F} cx="6.5" cy="15.5" r="2.2"/><circle ${F} cx="12" cy="15.5" r="2.2" opacity=".35"/><circle ${F} cx="17.5" cy="15.5" r="2.2" opacity=".35"/>`,
  globe: `<circle ${S} cx="12" cy="12" r="8.5"/><path ${S} d="M3.5 12h17M12 3.5c-3.2 3-3.2 14 0 17M12 3.5c3.2 3 3.2 14 0 17" stroke-width="2"/>`,
  trash: `<path ${S} d="M5 7h14M9.5 7V4.5h5V7M7 7l.8 12.5h8.4L17 7"/>`,
  sprout: `<path ${S} d="M12 21v-8"/><path ${F} d="M12 13c0-3.5-2.5-5.5-6.5-5.5C5.5 11 8 13 12 13zM12 11c0-3.5 2.5-6 6.5-6 0 3.5-2.5 6-6.5 6z"/>`,
  sapling: `<path ${S} d="M12 21v-9"/><circle ${F} cx="12" cy="8.5" r="5.5"/>`,
  tree: `<path ${S} d="M12 21.5v-6" stroke-width="3.2"/><path ${F} d="M12 2 5.5 10h3L4.5 16.5h15L15.5 10h3z"/>`
} as const;
export type IconName = keyof typeof ICONS;
export function iconSvg(name: IconName, size = 28): string {
  return `<svg class="pp-ico" viewBox="0 0 24 24" width="${size}" height="${size}" aria-hidden="true">${ICONS[name]}</svg>`;
}
