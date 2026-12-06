// The landing page builds to static HTML in dist/, which the worker serves at the site root.
import { defineConfig } from "astro/config";

export default defineConfig({
  devToolbar: { enabled: false },
  // Optional: the public URL, so link previews (og:image) are absolute. Unset, they stay relative.
  ...(process.env.SITE_URL ? { site: process.env.SITE_URL } : {}),
  // Astro's prerender step imports `cookie` from dist/, outside pnpm's tree. Bundling it keeps the
  // build from resolving whatever copy sits in a parent folder (or failing to find one).
  vite: { environments: { prerender: { resolve: { noExternal: ["cookie"] } } } },
});
