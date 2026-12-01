// @ts-check
import { defineConfig } from 'astro/config';
import sitemap from '@astrojs/sitemap';

export default defineConfig({
  site: 'https://phpont.github.io',
  output: 'static',
  trailingSlash: 'always',
  integrations: [
    sitemap({
      // Research endpoints under /epic-research/ are static files, never pages; keep 404 out too.
      filter: (page) => !page.includes('/404'),
    }),
  ],
  build: { inlineStylesheets: 'auto' },
  devToolbar: { enabled: false },
  vite: { build: { assetsInlineLimit: 2048 } },
});
