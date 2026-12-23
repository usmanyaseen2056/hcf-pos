import { MutationCache, QueryCache, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router';
// Fonts are bundled with the app so screens look right without internet.
import '@fontsource/inter/400.css';
import '@fontsource/inter/500.css';
import '@fontsource/inter/600.css';
import '@fontsource/inter/700.css';
import '@fontsource/libre-baskerville/400.css';
import '@fontsource/libre-baskerville/700.css';
import './styles/global.css';
import { ApiError, SESSION_CODES } from './api/client';
import { App } from './App';
import { DemoBanner } from './demo/DemoBanner';
import { installSelectOnFocus } from './numbers';

/** When any request says "signed out", "locked" or "change password", re-read who is signed in. */
function onApiError(error: unknown) {
  if (error instanceof ApiError && SESSION_CODES.has(error.code)) {
    void queryClient.invalidateQueries({ queryKey: ['me'] });
  }
}

const queryClient = new QueryClient({
  queryCache: new QueryCache({ onError: onApiError }),
  mutationCache: new MutationCache({ onError: onApiError }),
  defaultOptions: {
    queries: {
      retry: (count, error) => !(error instanceof ApiError) && count < 1,
    },
  },
});

installSelectOnFocus(document);

const root = document.getElementById('root');
if (!root) throw new Error('Missing #root element');

createRoot(root).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        {/* The online demo only (branch "demo"): "DEMO — test data only". */}
        <DemoBanner />
        <App />
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
);
