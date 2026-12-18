/** App icons for the made-up apps: plain squircles with one glyph each. */
import tempoIcon from '../../../assets/tempo-icon.svg?url'

const squircle = (background: string, glyph: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${background}" stop-opacity="0.92"/><stop offset="1" stop-color="${background}"/></linearGradient></defs><rect x="4" y="4" width="56" height="56" rx="13" fill="url(#g)"/>${glyph}</svg>`

const ICONS: Record<string, string> = {
  Browser: squircle('#4f7fa8', '<circle cx="32" cy="32" r="15" fill="none" stroke="#fff" stroke-width="3"/><path d="M17 32h30M32 17c-6 8-6 22 0 30M32 17c6 8 6 22 0 30" fill="none" stroke="#fff" stroke-width="2.4"/>'),
  Writer: squircle('#f3f1ea', '<rect x="20" y="15" width="24" height="34" rx="3" fill="#fff" stroke="#9aa08f" stroke-width="2"/><path d="M25 24h14M25 30h14M25 36h10" stroke="#6a7d4c" stroke-width="2.4" stroke-linecap="round"/>'),
  Code: squircle('#2f3330', '<path d="M26 23l-9 9 9 9M38 23l9 9-9 9" fill="none" stroke="#87a878" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/>'),
  Chat: squircle('#d99a3d', '<path d="M18 22a5 5 0 0 1 5-5h18a5 5 0 0 1 5 5v13a5 5 0 0 1-5 5H29l-8 6v-6h0a5 5 0 0 1-3-5z" fill="#fff"/>')
}

const dataUrl = (svg: string) => 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg)

export const appIconDataUrl = (appName: string): string | null => {
  if (appName === 'Tempo') return tempoIcon
  return ICONS[appName] ? dataUrl(ICONS[appName]) : null
}
