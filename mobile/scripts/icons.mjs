/**
 * Draws the website's icons (Lucide, ISC licence) as white pictures for the phone app, so
 * both show the same ones without a native SVG library. `Icon` (src/components/Icon.tsx)
 * gives them their colour.
 *
 *   node mobile/scripts/icons.mjs     after changing the list; needs `npm ci` at the root
 *
 * Writes assets/icons/*.png and src/components/iconFiles.ts.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const ICONS = `
activity archive archive-restore arrow-left arrow-right award badge-percent bell bell-ring
book-open calculator calendar-check calendar-clock calendar-days calendar-x chart-column
chart-pie check check-check chevron-down chevron-left chevron-right circle circle-alert
circle-check circle-dot circle-question-mark circle-x clipboard-check clipboard-list clipboard-pen
clipboard-pen-line clock cloud-off copy external-link eye eye-off file-down file-image
file-text folder-open gauge graduation-cap history house id-card inbox indian-rupee info key-round
link-2 list-checks list-todo log-out mail mail-check mail-open mail-warning map-pin medal megaphone
menu message-circle message-square message-square-plus messages-square minus monitor
monitor-smartphone moon newspaper notebook-pen palette paperclip percent phone plus power presentation
receipt-indian-rupee refresh-cw rotate-ccw school search send settings share-2 shield-check
sigma smartphone sparkles square-pen sun tablet thumbs-down thumbs-up trash-2 trending-down
trending-up triangle-alert user-check user-plus user-round user-x users users-round wallet x
`
  .trim()
  .split(/\s+/)
  .sort();

/** Pixels: 28 dp, the largest icon, on the sharpest phones. */
const SIZE = 96;

const mobile = path.resolve(import.meta.dirname, '..');
const root = path.resolve(mobile, '..');
const { chromium } = createRequire(path.join(root, 'package.json'))('@playwright/test');
const lucide = path.join(root, 'node_modules/lucide-react/dist/esm/icons');

const attributes = (values) =>
  Object.entries(values)
    .filter(([name]) => name !== 'key')
    .map(([name, value]) => `${name}="${value}"`)
    .join(' ');

/** An icon that was renamed keeps its old file, which only points to the new one. */
async function shapesOf(name) {
  const file = path.join(lucide, `${name}.mjs`);
  const renamed = readFileSync(file, 'utf8').match(/^export \{ default \} from '\.\/(.+)\.mjs'/);
  if (renamed) return shapesOf(renamed[1]);
  const { __iconData } = await import(pathToFileURL(file).href);
  return __iconData.node.map(([tag, values]) => `<${tag} ${attributes(values)}/>`).join('');
}

const browser = await chromium.launch({ channel: 'msedge' });
const page = await browser.newPage({ viewport: { width: SIZE, height: SIZE } });
mkdirSync(path.join(mobile, 'assets/icons'), { recursive: true });
for (const name of ICONS) {
  const shapes = await shapesOf(name);
  await page.setContent(
    `<style>*{margin:0}svg{display:block}</style><svg xmlns="http://www.w3.org/2000/svg" ` +
      `width="${SIZE}" height="${SIZE}" viewBox="0 0 24 24" fill="none" stroke="#fff" ` +
      `stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${shapes}</svg>`,
  );
  await page.screenshot({
    path: path.join(mobile, `assets/icons/${name}.png`),
    omitBackground: true,
  });
}
await browser.close();

writeFileSync(
  path.join(mobile, 'src/components/iconFiles.ts'),
  `/** Made by scripts/icons.mjs: change the list there. */\n` +
    `export const iconFiles = {\n` +
    ICONS.map((name) => {
      const key = /^[a-z]+$/.test(name) ? name : `'${name}'`;
      return `  ${key}: require('../../assets/icons/${name}.png') as number,\n`;
    }).join('') +
    `};\n\nexport type IconName = keyof typeof iconFiles;\n`,
);
console.log(`${ICONS.length} icons`);
