import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import SelectionWorkbench from './pages/selection-workbench/SelectionWorkbench';
import './index.css';
import './standalone.css';

const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } } });
createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={queryClient}><SelectionWorkbench /></QueryClientProvider>,
);
