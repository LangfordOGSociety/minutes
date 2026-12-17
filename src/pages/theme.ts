const DARK = `
  --bg: #101013; --panel: #18181b; --ink: #fafafa; --muted: #c4c4ca; --line: #414149;
  --accent: #83d5d6; --accent-ink: #002023; --tint: #003539; --deep: #d8f5f4;
  --ok: #83d5d6; --warn: #fcd34d; --bad: #ff9890; --live: #ffa1c4; color-scheme: dark;
`;

/** Shared foundation, including forced light/dark themes for embedded players. */
export const THEME_CSS = String.raw`
@font-face {
  font-family: Inter; font-style: normal; font-weight: 100 900; font-display: swap;
  src: url("/assets/inter-latin.woff2") format("woff2");
}
:root {
  --bg: #fafafa; --panel: #fff; --ink: #18181b; --muted: #52525b; --line: #e4e4e7;
  --accent: #00747a; --accent-ink: white; --tint: #edfafa; --deep: #00484d;
  --ok: #006658; --warn: #855100; --bad: #aa271b; --live: #a02354;
  --shadow: 0 6px 20px #18181b08; --code: var(--panel); color-scheme: light;
}
@media (prefers-color-scheme: dark) {
  :root:not([data-theme="light"]) { ${DARK} }
}
:root[data-theme="dark"] { ${DARK} }
* { box-sizing: border-box; }
[hidden] { display: none !important; }
html { scroll-padding-top: 110px; }
body { margin: 0; background: var(--bg); color: var(--ink);
  font: 16px/1.5 Inter, system-ui, sans-serif; font-variant-numeric: tabular-nums; }
:focus-visible { outline: 2px solid #009398 !important; outline-offset: 2px; }
h1, h2, h3 { letter-spacing: -.025em; font-weight: 900; line-height: 1.15; overflow-wrap: anywhere; }
a { color: var(--accent); }
a:hover { text-decoration: underline; }
input, select, textarea { min-width: 0; max-width: 100%; }
button:disabled { cursor: default; opacity: .6; }
button, .action { display: inline-flex; align-items: center; justify-content: center; gap: 6px;
  font: 700 14px/1.4 Inter, system-ui, sans-serif; background: var(--panel); color: var(--ink);
  padding: 9px 15px; border: 1px solid var(--line); border-radius: 999px; cursor: pointer; text-decoration: none; }
button:hover, .action:hover { border-color: var(--accent); text-decoration: none; }
button.primary, .action.primary { background: var(--ink); color: var(--panel); border-color: var(--ink); }
button.primary:hover, .action.primary:hover { background: color-mix(in srgb, var(--ink) 90%, var(--panel)); }
@media (prefers-reduced-motion: reduce) { * { scroll-behavior: auto !important; transition: none !important; } }
`;
