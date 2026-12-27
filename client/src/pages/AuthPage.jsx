/** Accessible sign in and registration experience. */
import { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.jsx';
import { errorMessage } from '../components/ui.jsx';
import Icon from '../components/Icon.jsx';

export default function AuthPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const { login, signup, isAuthenticated, profile, role, logout } = useAuth();
  const params = new URLSearchParams(location.search);
  const requested = params.get('mode') === 'signup' ? 'signup' : 'login';
  const [mode, setMode] = useState(requested);
  const [form, setForm] = useState({ name: '', email: '', password: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [showPassword, setShowPassword] = useState(false);

  useEffect(() => { setMode(requested); setError(''); }, [requested]);

  const change = (event) => setForm({ ...form, [event.target.name]: event.target.value });
  const switchMode = (nextMode) => {
    setMode(nextMode);
    setError('');
    const next = new URLSearchParams(location.search);
    next.set('mode', nextMode);
    navigate({ pathname: '/auth', search: `?${next.toString()}` }, { replace: true, state: location.state });
  };

  const submit = async (event) => {
    event.preventDefault(); setError('');
    if (!/^\S+@\S+\.\S+$/.test(form.email)) return setError('Enter a valid email address.');
    if (form.password.length < 6) return setError('Password must be at least 6 characters.');
    if (mode === 'signup' && form.name.trim().length < 2) return setError('Name must be at least 2 characters.');
    setBusy(true);
    try {
      const result = mode === 'signup' ? await signup(form) : await login(form);
      if (!result.success) { setError(result.error || 'Authentication failed.'); return; }
      navigate(location.state?.from || '/profile', { replace: true });
    } catch (err) { setError(errorMessage(err, 'Authentication failed.')); }
    finally { setBusy(false); }
  };

  return <section className="auth-layout animate-fade-in" data-state={busy ? 'loading' : error ? 'error' : 'ready'}>
    <div className="auth-story"><span className="auth-orbit orbit-one"/><span className="auth-orbit orbit-two"/><p className="eyebrow"><span className="eyebrow-line"/> THE GAME IS CALLING</p><h1>Belong to<br /><em>every moment.</em></h1><p className="auth-story-copy">Get closer to the action. Make your call, find your people, and make every over count.</p><div className="auth-benefits"><div><span><Icon name="prediction" size={18}/></span><p><b>Back your instincts</b><small>Make a prediction on every over.</small></p></div><div><span><Icon name="chat" size={18}/></span><p><b>Join the conversation</b><small>Share the match with fellow fans.</small></p></div></div></div>
    <div className="auth-panel">
      <div className="auth-form-card">
        <div className="auth-mobile-mark"><span className="brand-mark">k</span></div>
        <p className="eyebrow">YOUR MATCHDAY, YOUR WAY</p>
        <h2>{mode === 'login' ? 'Welcome back.' : 'Join the crowd.'}</h2>
        <p className="auth-subtitle">{mode === 'login' ? 'Sign in and get back to the action.' : 'Create an account. The next over is yours.'}</p>

        {isAuthenticated && <div className="auth-signed-in" role="status">
          <div className="auth-signed-in-copy"><span className="account-avatar">{(profile?.name || 'F').slice(0, 1).toUpperCase()}</span><div><b>Signed in as {profile?.name || (role === 'admin' ? 'Admin' : 'Fan')}</b><small>You can switch account below, or go to your profile.</small></div></div>
          <div className="auth-signed-in-actions"><button type="button" className="btn btn-secondary btn-sm" onClick={() => navigate('/profile')}>Open profile</button><button type="button" className="btn btn-outline btn-sm" onClick={() => { logout(); setError(''); setForm({ name: '', email: '', password: '' }); }}>Sign out</button></div>
        </div>}

        <div className="auth-tabs" role="tablist" aria-label="Account access">
          <button type="button" role="tab" aria-selected={mode === 'login'} onClick={() => switchMode('login')}>Sign in</button>
          <button type="button" role="tab" aria-selected={mode === 'signup'} onClick={() => switchMode('signup')}>Create account</button>
        </div>

        {error && <p role="alert" className="auth-error"><span>!</span>{error}</p>}

        <form onSubmit={submit} className="auth-form" aria-busy={busy} noValidate>
          {mode === 'signup' && <label htmlFor="name">Your name<input id="name" name="name" value={form.name} onChange={change} autoComplete="name" placeholder="How fans will know you" minLength={2} maxLength={50} required /></label>}
          <label htmlFor="email">Email address<input id="email" name="email" type="email" value={form.email} onChange={change} autoComplete="email" placeholder="you@example.com" required /></label>
          <label htmlFor="password">Password<span className="password-wrap"><input id="password" name="password" type={showPassword ? 'text' : 'password'} value={form.password} onChange={change} autoComplete={mode === 'login' ? 'current-password' : 'new-password'} placeholder="At least 6 characters" minLength={6} required /><button type="button" aria-label={showPassword ? 'Hide password' : 'Show password'} onClick={() => setShowPassword(!showPassword)}><Icon name={showPassword ? 'eyeOff' : 'eye'} size={17}/></button></span></label>
          <button type="submit" disabled={busy} aria-busy={busy} className="auth-submit">{busy ? 'Just a moment…' : mode === 'login' ? (isAuthenticated ? 'Sign in with another account' : 'Sign in to Krikbuzz') : 'Create my account'}<Icon name="arrow" size={17}/></button>
        </form>
        <p className="auth-terms">By continuing, you agree to keep match chat respectful and fun for everyone.</p>
      </div>

      <p className="auth-switch">{mode === 'login' ? 'New to the crowd?' : 'Already have an account?'} <button type="button" onClick={() => switchMode(mode === 'login' ? 'signup' : 'login')}>{mode === 'login' ? 'Create your account' : 'Sign in instead'}</button></p>
      <p className="auth-back-home"><button type="button" onClick={() => navigate('/')}>← Back to home</button></p>
    </div>
  </section>;
}
