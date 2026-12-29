import type { ReactNode } from 'react';
import { createBrowserRouter, Navigate } from 'react-router';
import { AppLayout } from './components/AppLayout';
import { NAV_ITEMS } from './nav';
import { EquityPage } from './pages/EquityPage';
import { NashIcmPage } from './pages/NashIcmPage';
import { StatsPage } from './pages/StatsPage';
import { ToolsPage } from './pages/ToolsPage';
import { HandDetailPage } from './pages/HandDetailPage';
import { HandsPage } from './pages/HandsPage';
import { ImportPage } from './pages/ImportPage';
import { MatchDetailPage, MatchesPage } from './pages/MatchesPage';
import { PlaceholderPage } from './pages/PlaceholderPage';
import { RangesPage } from './pages/RangesPage';
import { ReplayerIndexPage, ReplayerPage } from './pages/ReplayerPage';

const IMPLEMENTED: Record<string, ReactNode> = {
  hands: <HandsPage />,
  matches: <MatchesPage />,
  import: <ImportPage />,
  ranges: <RangesPage />,
  replayer: <ReplayerIndexPage />,
  equity: <EquityPage />,
  tools: <ToolsPage />,
  nash: <NashIcmPage />,
  stats: <StatsPage />,
};

export const router = createBrowserRouter([
  {
    path: '/',
    element: <AppLayout />,
    children: [
      { index: true, element: <Navigate to="/hands" replace /> },
      { path: 'hands/:id', element: <HandDetailPage /> },
      { path: 'matches/:id', element: <MatchDetailPage /> },
      { path: 'replayer/:id', element: <ReplayerPage /> },
      { path: 'ranges/:id', element: <RangesPage /> },
      ...NAV_ITEMS.map((n) => ({
        path: n.path,
        element: IMPLEMENTED[n.path] ?? <PlaceholderPage title={n.label} milestone={n.milestone} />,
      })),
    ],
  },
]);
