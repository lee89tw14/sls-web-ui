import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

// index.html's Content-Security-Policy allows no inline script or style, and the dev server needs both
// (the React Refresh preamble, CSS injected as <style>). `npm run dev` serves the page without that meta
// tag; the build keeps it.
const devWithoutCsp: Plugin = {
  name: 'dev-without-csp',
  apply: 'serve',
  transformIndexHtml: (html) => html.replace(/\n\s*<meta http-equiv="Content-Security-Policy"[^>]*>/, ''),
};

export default defineConfig({
  base: './', // relative URLs: the page works from any path, as the plain files did
  plugins: [react(), devWithoutCsp],
  build: {
    cssMinify: false, // the browser gets style.css as written
  },
});
