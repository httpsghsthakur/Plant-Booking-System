import '@fontsource-variable/manrope/index.css'
import '@fontsource-variable/source-serif-4/index.css'
import '@fontsource-variable/noto-sans-devanagari/index.css'
import React from 'react';
import ReactDOM from 'react-dom/client';
import './i18n';
import './index.css';
import { App } from './App';

import { prepareNavigation } from './lib/navigation';

prepareNavigation();
ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
