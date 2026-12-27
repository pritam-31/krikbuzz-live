import React from 'react';
import ReactDOM from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createBrowserRouter, Navigate, RouterProvider, useLocation } from 'react-router-dom';

import RootLayout from './layouts/RootLayout.jsx';
import HomePage from './pages/HomePage.jsx';
import AuthPage from './pages/AuthPage.jsx';
import LiveMatchCentrePage from './pages/LiveMatchCentrePage.jsx';
import PredictionsPage from './pages/PredictionsPage.jsx';
import LeaderboardPage from './pages/LeaderboardPage.jsx';
import ChatPage from './pages/ChatPage.jsx';
import AIPage from './pages/AIPage.jsx';
import AdminPage from './pages/AdminPage.jsx';
import ProfilePage from './pages/ProfilePage.jsx';
import { AuthProvider, useAuth } from './context/AuthContext.jsx';
import { ThemeProvider } from './context/ThemeContext.jsx';
import { MatchSocketProvider } from './context/MatchSocketContext.jsx';
import './index.css';

/** Every route except /auth requires sign-in/sign-up first. */
function AuthGate() {
  const { isAuthenticated } = useAuth();
  const location = useLocation();
  if (location.pathname !== '/auth' && !isAuthenticated) {
    return <Navigate to="/auth" replace state={{ from: location.pathname + location.search }} />;
  }
  if (location.pathname === '/auth' && isAuthenticated) {
    return <Navigate to={location.state?.from || '/'} replace />;
  }
  return <RootLayout />;
}

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { retry: 1, refetchOnWindowFocus: false, staleTime: 1000 },
  },
});

const router = createBrowserRouter([
  {
    path: '/',
    element: <AuthGate />,
    children: [
      { index: true, element: <HomePage /> },
      { path: 'auth', element: <AuthPage /> },
      { path: 'live', element: <LiveMatchCentrePage /> },
      { path: 'live/:matchId', element: <LiveMatchCentrePage /> },
      { path: 'predictions', element: <PredictionsPage /> },
      { path: 'leaderboard', element: <LeaderboardPage /> },
      { path: 'chat', element: <ChatPage /> },
      { path: 'ask', element: <AIPage /> },
      { path: 'admin', element: <AdminPage /> },
      { path: 'profile', element: <ProfilePage /> },
    ],
  },
]);

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <AuthProvider>
          <MatchSocketProvider matchId="demo">
            <RouterProvider router={router} />
          </MatchSocketProvider>
        </AuthProvider>
      </ThemeProvider>
    </QueryClientProvider>
  </React.StrictMode>
);

// Prompt 16 PWA bonus: installable shell + last-known-score offline support.
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' })
      .then((registration) => {
        const hadController = Boolean(navigator.serviceWorker.controller);
        registration.addEventListener('updatefound', () => {
          const installing = registration.installing;
          if (!installing) return;
          installing.addEventListener('statechange', () => {
            if (installing.state === 'activated' && hadController) {
              // Reload once when a newer service worker takes over so stale
              // cached HTML/assets (and old inline scripts) are replaced.
              if (!sessionStorage.getItem('krikbuzz-sw-reloaded')) {
                sessionStorage.setItem('krikbuzz-sw-reloaded', '1');
                window.location.reload();
              }
            }
          });
        });
        registration.update().catch(() => undefined);
      })
      .catch(() => undefined);
  });
}
