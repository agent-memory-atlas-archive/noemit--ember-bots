import * as React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { CrashBoundary } from './components/CrashBoundary';
import { RemoteAppStatus } from './components/RemoteAppStatus';
import { RemoteAppBoundary } from './components/RemoteAppBoundary';
import { TooltipProvider } from '@/components/ui/tooltip';
import './styles.css';

const LazyDocumentPopoutView = React.lazy(() =>
  import('./components/DocumentPreviewDialog').then((mod) => ({ default: mod.DocumentPopoutView }))
);

const installCrashListeners = () => {
  window.addEventListener('error', (event) => {
    const err = event.error instanceof Error ? event.error : null;
    void window.ember
      ?.logCrash?.({
        source: 'renderer:error',
        message: err?.message || event.message || 'Uncaught renderer error',
        stack: err?.stack ?? (event.filename ? `${event.filename}:${event.lineno}:${event.colno}` : ''),
      })
      ?.catch(() => {});
  });
  window.addEventListener('unhandledrejection', (event) => {
    const reason = event.reason;
    const err = reason instanceof Error ? reason : null;
    void window.ember
      ?.logCrash?.({
        source: 'renderer:unhandledrejection',
        message: err?.message || (typeof reason === 'string' ? reason : 'Unhandled promise rejection'),
        stack: err?.stack ?? '',
      })
      ?.catch(() => {});
  });
};

const boot = async () => {
  installCrashListeners();
  const remote = !window.ember && !import.meta.env.DEV;
  if (!window.ember) {
    if (import.meta.env.DEV) await import('./dev/mockBridge');
    else await import('./remoteBridge');
  }
  const isDocPopout = new URLSearchParams(window.location.search).get('docPopout') === '1';
  const container = document.getElementById('root');
  if (container) {
    createRoot(container).render(
      <React.StrictMode>
        <CrashBoundary>
          {remote && <RemoteAppStatus />}
          <RemoteAppBoundary remote={remote}>
            {isDocPopout ? (
              <TooltipProvider delayDuration={300}>
                <React.Suspense fallback={null}>
                  <LazyDocumentPopoutView />
                </React.Suspense>
              </TooltipProvider>
            ) : (
              <App />
            )}
          </RemoteAppBoundary>
        </CrashBoundary>
      </React.StrictMode>
    );
  }
};

void boot();
