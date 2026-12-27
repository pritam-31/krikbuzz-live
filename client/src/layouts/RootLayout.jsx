import { Link, NavLink, Outlet, ScrollRestoration, useNavigate } from 'react-router-dom';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import api from '../api.js';
import { useAuth } from '../context/AuthContext.jsx';
import { useOfflineScore } from '../hooks/useOfflineScore.js';
import { useTheme } from '../context/ThemeContext.jsx';
import { useSharedMatchSocket } from '../context/MatchSocketContext.jsx';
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
  { to: '/more', label: 'More', icon: 'menu', more: true },
];

export default function RootLayout() {
  const navigate = useNavigate();
  const { isAuthenticated, user, profile, role } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const [moreOpen, setMoreOpen] = useState(false);
  const socket = useSharedMatchSocket();
  const { data: health, isLoading: healthLoading } = useQuery({
    queryKey: ['health'], queryFn: async () => (await api.get('/api/health')).data,
    retry: 1, refetchInterval: 30000,
  });
  const links = role === 'admin' ? [...baseLinks, { to: '/admin', label: 'Admin' }] : baseLinks;
  const apiOnline = health?.status === 'ok';
  const { offline, saved } = useOfflineScore();
  const savedTime = saved?.savedAt ? new Date(saved.savedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : null;
  const wsLabel = socket?.status === 'live' ? 'Live' : socket?.status === 'reconnecting' ? 'Reconnecting' : 'Connecting';
  const wsTone = socket?.status === 'live' ? 'online' : socket?.status === 'reconnecting' ? 'warn' : '';

  return (
    <div className="app-shell flex min-h-screen flex-col">
      <a href="#main-content" className="skip-link">Skip to content</a>
      <header className="site-header">
        <div className="header-inner">
          <Link to="/" className="brand" aria-label="Krikbuzz Live home">
            <span className="brand-mark" aria-hidden="true"><span>k</span></span>
            <span className="brand-name">krikbuzz<span>live</span></span>
          </Link>
          <nav aria-label="Main navigation" className="main-nav desktop-nav">
            {links.map(({ to, label, end }) => <NavLink key={to} to={to} end={end} className={({ isActive }) => `nav-link${isActive ? ' active' : ''}`}>{label}</NavLink>)}
          </nav>
          <div className="header-actions">
            <span role="status" className={`api-status ${apiOnline ? 'online' : ''}`} title={apiOnline ? 'API health check passed' : 'Checking API health'}><i />{apiOnline ? 'API online' : healthLoading ? 'Connecting' : 'Offline'}</span>
            <span role="status" className={`api-status ${wsTone}`} title="Live feed connection"><i />{wsLabel}</span>
            <button className="theme-toggle" type="button" aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`} aria-pressed={theme === 'dark'} onClick={toggleTheme}><Icon name={theme === 'dark' ? 'sun' : 'moon'} size={16} /><span className="theme-toggle-label">{theme === 'dark' ? 'Light' : 'Dark'}</span></button>
            {isAuthenticated ? <Link to="/profile" className="account-group" aria-label="Open profile"><span className="account-avatar">{(profile?.name || user?.id || 'F').slice(0, 1).toUpperCase()}</span><span className="account-name">{profile?.name || (role === 'admin' ? 'Admin' : 'Fan')}</span></Link> : <button type="button" onClick={() => navigate('/auth')} className="btn btn-accent btn-sm header-cta">Join <span aria-hidden="true">↗</span></button>}
          </div>
        </div>
      </header>
      {offline && <div role="status" data-testid="offline-banner" className="offline-banner">You’re offline · Last score saved {savedTime || 'recently'} {saved?.match && <strong>{saved.match.runs}/{saved.match.wickets} · {saved.match.overs || `${saved.match.over}.${saved.match.legalBalls || 0}`} ov</strong>}</div>}
      <main id="main-content" tabIndex={-1} className={`page-wrap flex-1 focus:outline-none${isAuthenticated ? ' has-bottom-nav' : ''}`}><Outlet /></main>
      {isAuthenticated && <nav className="mobile-bottom-nav" aria-label="Quick navigation">
        {bottomLinks.map(({ to, label, icon, end, more }) => more ? (
          <button key={to} type="button" className={`bottom-link${moreOpen ? ' active' : ''}`} aria-expanded={moreOpen} aria-controls="mobile-more-sheet" onClick={() => setMoreOpen((v) => !v)}><Icon name={icon} size={20} /><span>{label}</span></button>
        ) : (
          <NavLink key={to} to={to} end={end} className={({ isActive }) => `bottom-link${isActive ? ' active' : ''}`} onClick={() => setMoreOpen(false)}><Icon name={icon} size={20} /><span>{label}</span></NavLink>
        ))}
      </nav>}
      {moreOpen && isAuthenticated && <div className="mobile-more-sheet" id="mobile-more-sheet">
        <button type="button" className="mobile-more-backdrop" aria-label="Close menu" onClick={() => setMoreOpen(false)} />
        <div className="mobile-more-panel card-strong">
          <div className="mobile-more-head"><span>More</span><button type="button" className="btn btn-ghost btn-sm" onClick={() => setMoreOpen(false)}>Close</button></div>
          <div className="mobile-more-links">
            <NavLink to="/chat" className="mobile-more-link" onClick={() => setMoreOpen(false)}><Icon name="chat" size={18} />Fan chat</NavLink>
            <NavLink to="/ask" className="mobile-more-link" onClick={() => setMoreOpen(false)}><Icon name="spark" size={18} />Ask Match</NavLink>
            <NavLink to="/profile" className="mobile-more-link" onClick={() => setMoreOpen(false)}><Icon name="user" size={18} />Profile</NavLink>
            {role === 'admin' && <NavLink to="/admin" className="mobile-more-link" onClick={() => setMoreOpen(false)}><Icon name="trophy" size={18} />Admin</NavLink>}
          </div>
        </div>
      </div>}
      <footer className={`site-footer${isAuthenticated ? ' has-bottom-nav' : ''}`}><div><Link to="/" className="footer-brand">krikbuzz<span>live</span></Link><span>Every ball. Every moment.</span></div><span>India AI Open · {new Date().getFullYear()}</span></footer>
      <ScrollRestoration />
    </div>
  );
}
