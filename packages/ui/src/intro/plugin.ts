import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { transformWithEsbuild, type Plugin } from 'vite';

const read = (name: string) => readFileSync(fileURLToPath(new URL(name, import.meta.url)));

/** Comments and line breaks stay in the source, not in every page sent. */
const compact = (html: string) =>
  html
    .replace(/<!--.*?-->/gs, '')
    .replace(/\s+/g, ' ')
    .replace(/> </g, '><')
    .trim();

/**
 * Puts the start-up screen and the opening animation into an app's index.html, so they
 * show while the app itself is still downloading. The script and the logo become files
 * with a hash in their name, which browsers keep like the app's other files.
 */
export function educonnectIntro({ sessionKey }: { sessionKey: string }): Plugin {
  async function parts() {
    const script = await transformWithEsbuild(read('./boot.js').toString(), 'boot.js', {
      minify: true,
    });
    const style = await transformWithEsbuild(read('./intro.css').toString(), 'intro.css', {
      loader: 'css',
      minify: true,
    });
    const asset = (name: string, type: string, body: Buffer) => {
      const [stem, ending] = name.split('.');
      const hash = createHash('sha256').update(body).digest('hex').slice(0, 8);
      return { path: `assets/${stem}-${hash}.${ending}`, type, body };
    };
    return {
      style: style.code.trim(),
      boot: asset('boot.js', 'text/javascript', Buffer.from(script.code)),
      logo: asset('logo.webp', 'image/webp', read('./logo.webp')),
    };
  }

  return {
    name: 'educonnect-intro',
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        if (!request.url?.startsWith('/assets/')) return next();
        parts().then(({ boot, logo }) => {
          const file = [boot, logo].find(({ path }) => request.url === `/${path}`);
          if (!file) return next();
          response.setHeader('Content-Type', file.type);
          response.end(file.body);
        }, next);
      });
    },
    async generateBundle() {
      const { boot, logo } = await parts();
      for (const { path, body } of [boot, logo]) {
        this.emitFile({ type: 'asset', fileName: path, source: body });
      }
    },
    transformIndexHtml: {
      order: 'post',
      async handler(html) {
        const { style, boot, logo } = await parts();
        const head =
          `<style>${style}.intro-tile{background-image:url(/${logo.path})}</style>` +
          `<script src="/${boot.path}" data-session="${sessionKey}" data-logo="/${logo.path}"></script>`;
        const root = '<div id="root"></div>';
        if (!html.includes('</title>') || !html.includes(root)) {
          throw new Error(`index.html needs a <title> and ${root} for the start-up screen.`);
        }
        // The app's stylesheet moves below the start-up screen, which does not need it and
        // so shows without waiting for it. The app's own code still waits for the stylesheet.
        const sheets = /\s*<link rel="stylesheet"[^>]*>/g;
        const styles = (html.match(sheets) ?? []).map((tag) => tag.trim()).join('');
        return html
          .replace(sheets, '')
          .replace('</title>', () => `</title>${head}`)
          .replace(
            root,
            () =>
              `<div id="root">${compact(read('./boot.html').toString())}</div>` +
              compact(read('./intro.html').toString()) +
              styles,
          );
      },
    },
  };
}
