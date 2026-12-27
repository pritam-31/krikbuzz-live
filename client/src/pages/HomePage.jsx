/** Home: a live first matchday dashboard. */
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import api from '../api.js';
import { useAuth } from '../context/AuthContext.jsx';
import { LoadingState, ErrorState, EmptyState, Skeleton, errorMessage } from '../components/ui.jsx';

export default function HomePage() {
  const { isAuthenticated } = useAuth();
  const { data, isLoading, error, refetch } = useQuery({ queryKey: ['matches'], queryFn: async () => (await api.get('/api/matches')).data, retry: 1 });
  const match = data?.matches?.[0];
  const pageState = isLoading ? 'loading' : error ? 'error' : match ? 'ready' : 'empty';

  return <section className="home-page animate-fade-in" data-state={pageState}>
    <div className="home-intro"><div><p className="eyebrow"><span className="eyebrow-line" /> THE GAME, RIGHT NOW</p><h1>Cricket is better<br /><em>when it’s live.</em></h1><p className="intro-copy">Follow every delivery, read the game as it unfolds, and be part of the conversation.</p></div><div className="intro-aside"><span className="aside-number">01</span><span className="aside-rule" /><span className="aside-caption">YOUR MATCHDAY<br />STARTS HERE</span></div></div>

    {isLoading && <LoadingState label="Loading live match"><div className="score-hero score-loading"><div><Skeleton className="h-3 w-24" /><Skeleton className="mt-4 h-12 w-40" /></div><Skeleton className="h-20 w-20 rounded-full" /></div></LoadingState>}
    {!isLoading && error && <ErrorState title="We couldn’t load the match" message={errorMessage(error)} onRetry={() => refetch()} />}
    {!isLoading && !error && !match && <EmptyState icon="🏏" title="The pitch is getting ready" body="There are no live matches right now. Check back in a moment." action={<button type="button" onClick={() => refetch()} className="btn btn-outline">Refresh matches</button>} />}

    {!isLoading && !error && match && <article className="score-hero" data-state="ready">
      <div className="hero-topline"><span className="live-pill"><i /> {match.status || 'LIVE'} MATCH</span><span className="match-format">T20 · MATCH CENTRE</span></div>
      <div className="score-main"><div className="batting-team"><span className="team-kicker">BATTING</span><h2>{match.team1Name || 'Home'}</h2><div className="score-line"><strong>{match.runs}<small>/{match.wickets}</small></strong><span className="overs">{match.overs}<small> OVERS</small></span></div></div><div className="versus-mark">VS</div><div className="chasing-team"><span className="team-kicker">{match.target ? 'CHASING' : 'UP NEXT'}</span><h2>{match.team2Name || 'Away'}</h2><p>{match.target ? <>Target <strong>{match.target}</strong></> : 'Ready for the contest'}</p></div></div>
      <div className="hero-bottom"><div className="match-metrics"><div><span>RUN RATE</span><strong>{match.runRate ?? '—'}</strong></div>{match.requiredRate && <div><span>REQUIRED</span><strong>{match.requiredRate}</strong></div>}<div><span>DELIVERY</span><strong>#{match.latestSeq || 0}</strong></div></div><Link to={`/live/${match.matchId}`} className="hero-cta">Enter match centre <span aria-hidden="true">↗</span></Link></div>
    </article>}

    <div className="section-heading"><div><p className="eyebrow">MORE THAN THE SCORE</p><h2>Make it your matchday.</h2></div><span className="section-note">THE GAME IS BETTER TOGETHER</span></div>
    <div className="feature-grid">
      <Link to="/predictions" className="feature-card feature-predictions"><span className="feature-index">01 / PREDICT</span><span className="feature-symbol">↗</span><h3>Call the next over.</h3><p>Back your cricket instincts and see how your picks stack up.</p><span className="feature-link">Make a prediction <b>↗</b></span></Link>
      <Link to="/leaderboard" className="feature-card feature-leaderboard"><span className="feature-index">02 / COMPETE</span><span className="feature-symbol">✳</span><h3>Climb the table.</h3><p>Every smart call counts. Find your name among the sharpest fans.</p><span className="feature-link">View leaderboard <b>↗</b></span></Link>
      <Link to={isAuthenticated ? '/chat' : '/auth'} className="feature-card feature-community"><span className="feature-index">03 / CONNECT</span><span className="feature-symbol">◉</span><h3>Feel every moment.</h3><p>Share the big calls, celebrate the boundaries, live the match together.</p><span className="feature-link">Join the conversation <b>↗</b></span></Link>
    </div>
    {!isAuthenticated && <p className="join-note">A free account unlocks predictions, fan chat and your personal leaderboard profile. <Link to="/auth">Join Krikbuzz Live ↗</Link></p>}
  </section>;
}
