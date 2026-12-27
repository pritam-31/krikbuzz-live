import { useEffect, useState } from 'react';
import { useNavigate, useOutletContext } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import api from '../api.js';
import { useAuth } from '../context/AuthContext.jsx';
import Icon from '../components/Icon.jsx';
import { ErrorState, LoadingState, Skeleton } from '../components/ui.jsx';

export default function ProfilePage({ theme, onThemeChange }) {
  const outlet = useOutletContext();
  theme = theme ?? outlet?.theme ?? 'dark';
  onThemeChange = onThemeChange ?? outlet?.setTheme ?? (() => {});
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { profile: cachedProfile, setProfile, logout, role } = useAuth();
  const [name, setName] = useState(cachedProfile?.name || '');
  const [notice, setNotice] = useState('');
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['profile'], queryFn: async () => (await api.get('/api/auth/profile')).data.user,
    retry: 1,
  });
  const profile = data || cachedProfile;
  useEffect(() => { if (profile?.name) setName(profile.name); }, [profile?.name]);

  const update = useMutation({
    mutationFn: async (nextName) => (await api.patch('/api/auth/profile', { name: nextName })).data.user,
    onSuccess: (nextProfile) => {
      setProfile(nextProfile);
      queryClient.setQueryData(['profile'], nextProfile);
      setNotice('Your profile has been updated.');
    },
    onError: (err) => setNotice(err.response?.data?.error || 'Could not update your profile. Please try again.'),
  });
  const submit = (event) => { event.preventDefault(); setNotice(''); update.mutate(name.trim()); };
  const signOut = () => { logout(); navigate('/', { replace: true }); };

  return <section className="profile-page animate-fade-in">
    <header className="profile-heading"><div><p className="eyebrow"><span className="eyebrow-line" /> YOUR KRiKBUZZ</p><h1>Your profile.</h1><p>Make yourself at home in the game.</p></div><span className="profile-heading-icon"><Icon name="user" size={24} /></span></header>
    {isLoading && !profile ? <LoadingState label="Loading profile"><div className="card card-pad"><Skeleton className="h-16 w-16 rounded-full" /><Skeleton className="mt-5 h-5 w-40" /><Skeleton className="mt-3 h-10 w-full" /></div></LoadingState> : error && !profile ? <ErrorState title="Could not load your profile" message={error.response?.data?.error || 'Please check your connection and try again.'} onRetry={() => refetch()} /> : <>
      <div className="profile-layout">
        <article className="profile-card card"><div className="profile-banner"><span>FAN MEMBER</span><span className="profile-banner-spark"><Icon name="spark" size={22} /></span></div><div className="profile-identity"><div className="profile-avatar">{(profile?.name || 'F').slice(0,1).toUpperCase()}</div><div><h2>{profile?.name || 'Cricket fan'}</h2><p>{profile?.email || 'Email unavailable'}</p></div><span className="role-chip">{role || 'fan'}</span></div>
          <form className="profile-form" onSubmit={submit}><div className="profile-form-heading"><h3>Personal details</h3><span>YOUR ACCOUNT</span></div><label htmlFor="profile-name">Display name</label><input id="profile-name" className="input" value={name} onChange={(event) => setName(event.target.value)} minLength={2} maxLength={50} required /><p className="field-help">This is the name fans see in the match chat and leaderboard.</p><label htmlFor="profile-email">Email address</label><input id="profile-email" className="input profile-readonly" value={profile?.email || ''} readOnly /><p className="field-help">Email address is linked to your account.</p>{notice && <p className={`profile-notice ${notice.startsWith('Your') ? 'success' : 'error'}`} role="status">{notice}</p>}<button className="btn btn-primary profile-save" disabled={update.isPending || name.trim() === profile?.name}>{update.isPending ? 'Saving changes…' : 'Save changes'} <Icon name="arrow" size={16} /></button></form>
        </article>
        <aside className="profile-side"><section className="settings-card card"><p className="eyebrow">PREFERENCES</p><h3>Your display</h3><p>Choose the look that feels right for your matchday.</p><div className="theme-options"><button type="button" onClick={() => onThemeChange('dark')} className={`theme-option ${theme === 'dark' ? 'selected' : ''}`}><span className="theme-preview dark-preview"><Icon name="moon" size={16} /></span><span>Dark</span><span className="radio-dot" /></button><button type="button" onClick={() => onThemeChange('light')} className={`theme-option ${theme === 'light' ? 'selected' : ''}`}><span className="theme-preview light-preview"><Icon name="sun" size={16} /></span><span>Light</span><span className="radio-dot" /></button></div></section>
          <section className="profile-perks"><span><Icon name="spark" size={17} /></span><div><h3>Part of the crowd.</h3><p>Your account gives you a voice in chat, prediction history and a place on the leaderboard.</p></div></section>
          <button type="button" onClick={signOut} className="signout-button">Sign out of Krikbuzz <Icon name="arrow" size={15} /></button>
        </aside>
      </div>
    </>}
  </section>;
}
