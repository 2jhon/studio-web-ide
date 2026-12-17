import {StrictMode} from 'react';
import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import { AIProvider } from './contexts/AIContext';

const isRecursiveIdePreview =
  typeof window !== 'undefined' &&
  (window.location.pathname.startsWith('/__ws_preview') ||
    window.frameElement?.getAttribute('data-ide-preview') === 'true');

const rootEl = document.getElementById('root')!;

if (isRecursiveIdePreview) {
  rootEl.innerHTML =
    '<div style="background:#0e1015;color:#e2e8f0;font-family:sans-serif;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px;text-align:center;"><div><h2 style="margin:0 0 8px 0;font-size:16px;">Preview bloqueado contra recursão</h2><p style="margin:0;color:#94a3b8;font-size:13px;">Abra e execute o projeto pelo botão <strong>Rodar</strong> no topo da IDE.</p></div></div>';
} else {
  createRoot(rootEl).render(
    <StrictMode>
      <AIProvider>
        <App />
      </AIProvider>
    </StrictMode>,
  );
}
