// Entry point: read config.js and the URL once, create the store, render into <body>, start.
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import { StoreContext } from './hooks.ts';
import { createStore, readConfig, storedLang } from './store.ts';

const { cfg, loaded } = readConfig(window.SLS_UI_CONFIG, location);
const store = createStore({
  cfg,
  configLoaded: loaded,
  demo: new URLSearchParams(location.search).get('demo') === '1',
  lang: storedLang(),
});

// The page is the whole <body>, as index.html's markup was; React replaces the <noscript> note.
createRoot(document.body).render(
  <StrictMode>
    <StoreContext value={store}>
      <App />
    </StoreContext>
  </StrictMode>,
);
store.actions.start();
