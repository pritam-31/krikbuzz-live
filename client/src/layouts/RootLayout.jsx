/** App shell: broadcast inspired navigation and responsive match hub. */
import { Link, NavLink, Outlet, useNavigate } from 'react-router-dom';
import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import api from '../api.js';
import { useAuth } from '../context/AuthContext.jsx';
import { useOfflineScore } from '../hooks/useOfflineScore.js';
import Icon from '../components/Icon.jsx';

const baseLinks = [
  { to: '/', label: 'Overview', end: true },
  { to: '/live', label: 'Live centre' },
  { to: '/predictions', label: 'Predictions' },
  { to: '/leaderboard', label: 'Leaderboard' },
  { to: '/chat', label: 'Fan chat' },
  { to: '/ask', label: 'Ask Match' },
  { to: '/profile', label: 'Profile' },
];
const bottomLinks = [
  { to: '/', label: 'Home', icon: 'home', end: true },
  { to: '/live', label: 'Live', icon: 'live' },
  { to: '/predictions', label: 'Predict', icon: 'prediction' },
  { to: '/leaderboard', label: 'Ranks', icon: 'trophy' },
  { to: '/profile', label: 'Profile', icon: 'user' },
];

export default function RootLayout() {
  const navigate = useNavigate();
  const { isAuthenticated, user, profile, role } = useAuth();
  const [theme, setTheme] = useState(() => localStorage.getItem('krikbuzz-theme') || 'dark');
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem('krikbuzz-theme', theme);
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', theme === 'light' ? '#f5f7f0' : '#10241c');
  }, [theme]);
  const { data: health, isLoading: healthLoading } = useQuery({
    queryKey: ['health'], queryFn: async () => (await api.get('/api/health')).data,
    retry: 1, refetchInterval: 30000,
  });
  const links = role === 'admin' ? [...baseLinks, { to: '/admin', label: 'Admin' }] : baseLinks;
  const apiOnline = health?.status === 'ok';
  const { offline, saved } = useOfflineScore();
  const savedTime = saved?.savedAt ? new Date(saved.savedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : null;

  return (
    <div className="app-shell flex min-h-screen flex-col text-slate-100">
      <a href="#main-content" className="sr-only focus:not-sr-only focus:absolute focus:left-3 focus:top-3 focus:z-50 focus:rounded-lg focus:bg-lime-300 focus:px-3 focus:py-2 focus:font-bold focus:text-emerald-950">Skip to content</a>
      <header className="site-header">
        <div className="header-inner">
          <Link to="/" className="brand" aria-label="Krikbuzz Live home">
            <span className="brand-mark" aria-hidden="true"><span>k</span></span>
            <span className="brand-name">krikbuzz<span>live</span></span>
          </Link>
          <nav aria-label="Main navigation" className="main-nav">
            {links.map(({ to, label, end }) => <NavLink key={to} to={to} end={end} className={({ isActive }) => `nav-link${isActive ? ' active' : ''}`}>{label}</NavLink>)}
          </nav>
          <div className="header-actions">
            <span role="status" className={`api-status ${apiOnline ? 'online' : ''}`} title={apiOnline ? 'API health check passed' : 'Checking API health'}><i />{apiOnline ? 'Systems live' : healthLoading ? 'Connecting' : 'Offline'}</span>
            <button className="theme-toggle" type="button" aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`} onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}><Icon name={theme === 'dark' ? 'sun' : 'moon'} size={16} /></button>
            {isAuthenticated ? <Link to="/profile" className="account-group" aria-label="Open profile"><span className="account-avatar">{(profile?.name || user?.id || 'F').slice(0, 1).toUpperCase()}</span><span className="account-name">{profile?.name || (role === 'admin' ? 'Admin' : 'Fan')}</span></Link> : <button type="button" onClick={() => navigate('/auth')} className="btn btn-accent btn-sm">Join the club <span aria-hidden="true">↗</span></button>}
          </div>
        </div>
      </header>
      {offline && <div role="status" data-testid="offline-banner" className="offline-banner">You’re offline · Last score saved {savedTime || 'recently'} {saved?.match && <strong>{saved.match.runs}/{saved.match.wickets} · {saved.match.overs || `${saved.match.over}.${saved.match.legalBalls || 0}`} ov</strong>}</div>}
      <main id="main-content" tabIndex={-1} className={`page-wrap flex-1 focus:outline-none${isAuthenticated ? ' has-bottom-nav' : ''}`}><Outlet context={{ theme, setTheme }} /></main>
      {isAuthenticated && <nav className="mobile-bottom-nav" aria-label="Quick navigation">{bottomLinks.map(({ to, label, icon, end }) => <NavLink key={to} to={to} end={end} className={({ isActive }) => `bottom-link${isActive ? ' active' : ''}`}><Icon name={icon} size={19} /><span>{label}</span></NavLink>)}</nav>}
      <footer className={`site-footer${isAuthenticated ? ' has-bottom-nav' : ''}`}><div><Link to="/" className="footer-brand">krikbuzz<span>live</span></Link><span>Every ball. Every moment.</span></div><span>India AI Open · {new Date().getFullYear()}</span></footer>
    </div>
  );
}
