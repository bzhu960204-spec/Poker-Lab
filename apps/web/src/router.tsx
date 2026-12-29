import { type ComponentType, type ReactNode, Suspense, lazy } from 'react';
import { createBrowserRouter, Navigate } from 'react-router';
import { AppLayout } from './components/AppLayout';
import { NAV_ITEMS } from './nav';
import { PlaceholderPage } from './pages/PlaceholderPage';

/** Loads a page's code only when it is first visited. */
function page<K extends string>(load: () => Promise<Record<K, ComponentType>>, name: K): ReactNode {
  const Page: ComponentType = lazy(() => load().then((m) => ({ default: m[name] as ComponentType })));
  return (
    <Suspense fallback={<p className="text-slate-400">Loading…</p>}>
      <Page />
    </Suspense>
  );
}

const matches = () => import('./pages/MatchesPage');
const replayer = () => import('./pages/ReplayerPage');
const ranges = page(() => import('./pages/RangesPage'), 'RangesPage');

const IMPLEMENTED: Record<string, ReactNode> = {
  hands: page(() => import('./pages/HandsPage'), 'HandsPage'),
  matches: page(matches, 'MatchesPage'),
  import: page(() => import('./pages/ImportPage'), 'ImportPage'),
  ranges,
  replayer: page(replayer, 'ReplayerIndexPage'),
  equity: page(() => import('./pages/EquityPage'), 'EquityPage'),
  tools: page(() => import('./pages/ToolsPage'), 'ToolsPage'),
  nash: page(() => import('./pages/NashIcmPage'), 'NashIcmPage'),
  stats: page(() => import('./pages/StatsPage'), 'StatsPage'),
  drill: page(() => import('./pages/DrillPage'), 'DrillPage'),
};

export const router = createBrowserRouter([
  {
    path: '/',
    element: <AppLayout />,
    children: [
      { index: true, element: <Navigate to="/hands" replace /> },
      { path: 'hands/:id', element: page(() => import('./pages/HandDetailPage'), 'HandDetailPage') },
      { path: 'matches/:id', element: page(matches, 'MatchDetailPage') },
      { path: 'replayer/:id', element: page(replayer, 'ReplayerPage') },
      { path: 'ranges/:id', element: ranges },
      ...NAV_ITEMS.map((n) => ({
        path: n.path,
        element: IMPLEMENTED[n.path] ?? <PlaceholderPage title={n.label} milestone={n.milestone} />,
      })),
    ],
  },
]);
