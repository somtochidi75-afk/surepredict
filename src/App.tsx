import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  Trophy,
  Activity,
  RefreshCw,
  Zap,
  AlertCircle,
  Terminal,
  ExternalLink,
  Database,
  Shield,
  Radio,
  Receipt,
  Sparkles,
  Ticket,
  LogIn,
  LogOut,
  Sliders,
  ShieldAlert,
  FileText,
} from 'lucide-react';
import type { User } from 'firebase/auth';
import {
  auth,
  getRedirectResult,
  syncUserProfile,
  checkEmailBlocked,
  subscribeSiteSettings,
  DEFAULT_SITE_SETTINGS,
  type SiteSettingsData,
  type UserProfile,
  signOut,
  ADMIN_EMAIL,
  isAdminEmail,
} from './firebase';
import AuthModal, {
  type AuthModalStep,
  markOtpSessionVerified,
  clearOtpSessionVerified,
  hasOtpSessionVerified,
  isGoogleRedirectPending,
  clearGoogleRedirectPending,
} from './components/AuthModal';
import SavedSlipsModal from './components/SavedSlipsModal';
import AdminDashboard from './components/AdminDashboard';
import TermsModal from './components/TermsModal';
import TicketGeneratorSection from './components/TicketGeneratorSection';
import MatchDetailsModal from './components/MatchDetailsModal';

type FixtureScope = 'today' | 'live' | 'tomorrow' | 'upcoming' | 'finished' | 'all';

interface CompetitionSummary {
  id: string;
  name: string;
  logo: string | null;
  count: number;
}

async function fetchJsonWithRetry<T = any>(
  url: string,
  options?: RequestInit,
  retries = 1,
  delayMs = 700
): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await fetch(url, options);
      const rawText = await res.text();
      let parsed: any = null;
      try {
        parsed = rawText ? JSON.parse(rawText) : null;
      } catch {
        throw new Error(`Invalid JSON from ${url} (HTTP ${res.status})`);
      }
      if (!res.ok) {
        throw new Error(parsed?.error || `Request failed with HTTP ${res.status}`);
      }
      return parsed as T;
    } catch (err) {
      lastError = err;
      if (attempt < retries) {
        await new Promise((resolve) => setTimeout(resolve, delayMs * (attempt + 1)));
      }
    }
  }
  throw lastError instanceof Error ? lastError : new Error('Backend request failed.');
}

export default function App() {
  const initialIsAdminPath =
    typeof window !== 'undefined' && window.location.pathname.toLowerCase().startsWith('/admin');

  const [activeTab, setActiveTab] = useState<
    'live-centre' | 'fixtures' | 'ticket-generator' | 'sofascore-live' | 'predictions' | 'diagnostic' | 'admin'
  >('live-centre');
  const [connectionError, setConnectionError] = useState<string | null>(null);

  // Auth & Site Customizer state
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [userProfile, setUserProfile] = useState<UserProfile | null>(null);
  const [authInitialized, setAuthInitialized] = useState(false);
  const [attemptedAdminRoute, setAttemptedAdminRoute] = useState<boolean>(initialIsAdminPath);
  const [adminRestrictedNotice, setAdminRestrictedNotice] = useState<string | null>(null);
  const [siteSettings, setSiteSettings] = useState<SiteSettingsData>(DEFAULT_SITE_SETTINGS);
  const [authInitialTab, setAuthInitialTab] = useState<'signin' | 'signup' | 'forgot'>('signin');
  const [authModalStep, setAuthModalStep] = useState<AuthModalStep>('auth');
  const [pendingAuthProfile, setPendingAuthProfile] = useState<UserProfile | null>(null);
  const [authExternalError, setAuthExternalError] = useState<string | null>(null);
  const [isAuthModalOpen, setIsAuthModalOpen] = useState(false);
  const [isSavedSlipsModalOpen, setIsSavedSlipsModalOpen] = useState(false);
  const [isTermsModalOpen, setIsTermsModalOpen] = useState(false);

  const isAuthModalOpenRef = useRef(isAuthModalOpen);
  useEffect(() => {
    isAuthModalOpenRef.current = isAuthModalOpen;
  }, [isAuthModalOpen]);

  const isAdmin = Boolean(currentUser?.email && isAdminEmail(currentUser.email));

  // Matches & Competitions
  const [fixtureScope, setFixtureScope] = useState<FixtureScope>('today');
  const [allCompetitions, setAllCompetitions] = useState<CompetitionSummary[]>([]);
  const [matchesData, setMatchesData] = useState<{
    matches: any[];
    total: number;
    counts: {
      all: number;
      live: number;
      today: number;
      tomorrow: number;
      upcoming: number;
      finished: number;
      postponed: number;
    };
    timezone: string;
    lagosToday: string;
    lagosTomorrow: string;
    lastUpdated: string;
  }>({
    matches: [],
    total: 0,
    counts: { all: 0, live: 0, today: 0, tomorrow: 0, upcoming: 0, finished: 0, postponed: 0 },
    timezone: 'Africa/Lagos',
    lagosToday: '',
    lagosTomorrow: '',
    lastUpdated: '',
  });
  const [loadingMatches, setLoadingMatches] = useState(false);
  const [testing, setTesting] = useState(false);

  // Analysis & Modals
  const [selectedMatchId, setSelectedMatchId] = useState<string | null>(null);
  const [fullReport, setFullReport] = useState<any>(null);
  const [loadingReport, setLoadingReport] = useState(false);
  const [reportError, setReportError] = useState<string | null>(null);
  const lastLoadedMatchIdRef = useRef<string | null>(null);

  const [detailsModalMatch, setDetailsModalMatch] = useState<any | null>(null);
  const [detailsModalReport, setDetailsModalReport] = useState<any | null>(null);
  const [loadingDetailsModal, setLoadingDetailsModal] = useState(false);

  const [oddsCounts, setOddsCounts] = useState({ today: 0, live: 0, all: 0 });
  const [selectedCompetition, setSelectedCompetition] = useState('eng.1');

  const fetchMatches = useCallback(async () => {
    setLoadingMatches(true);
    try {
      const params = new URLSearchParams({ scope: fixtureScope });
      const data = await fetchJsonWithRetry(`/api/matches?${params.toString()}`, undefined, 1);
      setMatchesData({
        matches: Array.isArray(data?.matches) ? data.matches : [],
        total: Number(data?.total || 0),
        counts: data?.counts || {
          all: 0,
          live: 0,
          today: 0,
          tomorrow: 0,
          upcoming: 0,
          finished: 0,
          postponed: 0,
        },
        timezone: data?.timezone || 'Africa/Lagos',
        lagosToday: data?.lagosToday || '',
        lagosTomorrow: data?.lagosTomorrow || '',
        lastUpdated: data?.lastUpdated || new Date().toISOString(),
      });
      if (!selectedMatchId && Array.isArray(data?.matches) && data.matches[0]?.id) {
        setSelectedMatchId(data.matches[0].id);
      }
      setConnectionError(null);
    } catch (err: any) {
      setConnectionError(err?.message || 'Unable to load match fixtures right now.');
    } finally {
      setLoadingMatches(false);
    }
  }, [fixtureScope, selectedMatchId]);

  const fetchOptionalCounts = useCallback(async () => {
    try {
      const [leaguesRes, oddsRes] = await Promise.allSettled([
        fetchJsonWithRetry('/api/leagues', undefined, 0),
        fetchJsonWithRetry('/api/odds/markets?scope=today', undefined, 0),
      ]);
      if (leaguesRes.status === 'fulfilled' && Array.isArray(leaguesRes.value?.allCompetitions)) {
        setAllCompetitions(leaguesRes.value.allCompetitions);
      }
      if (oddsRes.status === 'fulfilled' && oddsRes.value?.counts) {
        setOddsCounts(oddsRes.value.counts);
      }
    } catch {
      // Optional endpoints can be absent during early deployment.
    }
  }, []);

  const loadFullMatchReport = useCallback(async (matchId: string, switchTab = false) => {
    setSelectedMatchId(matchId);
    if (switchTab) setActiveTab('predictions');
    setLoadingReport(true);
    setReportError(null);
    try {
      const data = await fetchJsonWithRetry(`/api/analysis/${encodeURIComponent(matchId)}`, undefined, 0);
      setFullReport(data);
    } catch (err: any) {
      setReportError(err?.message || 'Report unavailable for this match.');
    } finally {
      setLoadingReport(false);
    }
  }, []);

  const openMatchDetailsModal = useCallback(async (matchObj: any) => {
    if (!matchObj?.id) return;
    setDetailsModalMatch(matchObj);
    setDetailsModalReport(matchObj.report || null);
    if (matchObj.report) {
      setLoadingDetailsModal(false);
      return;
    }
    setLoadingDetailsModal(true);
    try {
      const data = await fetchJsonWithRetry(`/api/analysis/${encodeURIComponent(matchObj.id)}`, undefined, 0);
      setDetailsModalReport(data);
    } catch {
      setDetailsModalReport(null);
    } finally {
      setLoadingDetailsModal(false);
    }
  }, []);

  // Guard /admin route
  useEffect(() => {
    if (!authInitialized || !attemptedAdminRoute) return;
    if (isAdmin) {
      setActiveTab('admin');
      setAdminRestrictedNotice(null);
    } else {
      if (typeof window !== 'undefined') {
        window.history.replaceState(null, '', '/');
      }
      setActiveTab('live-centre');
      setAdminRestrictedNotice('Admin access is restricted to the authorized administrator.');
    }
    setAttemptedAdminRoute(false);
  }, [authInitialized, isAdmin, attemptedAdminRoute]);

  // Handle Google redirect result once
  useEffect(() => {
    const wasRedirectPending = isGoogleRedirectPending();
    const isInPreviewIframe = typeof window !== 'undefined' && window.self !== window.top;

    getRedirectResult(auth)
      .then(async (result) => {
        clearGoogleRedirectPending();
        if (!result?.user) {
          if (wasRedirectPending && !auth.currentUser) {
            setAuthExternalError(
              isInPreviewIframe
                ? 'Google sign-in redirect was blocked in this frame. Open in a full Chrome tab or use email & password.'
                : 'Google sign-in did not return a session. Try email & password.'
            );
            setAuthInitialTab('signin');
            setAuthModalStep('auth');
            setIsAuthModalOpen(true);
          }
          return;
        }
        const user = result.user;
        const cleanEmail = (user.email || '').trim().toLowerCase();
        const blockStatus = await checkEmailBlocked(cleanEmail);
        if (blockStatus.blocked) {
          clearOtpSessionVerified(user.uid);
          await signOut(auth);
          setAuthExternalError(`Account blocked: ${blockStatus.reason || 'Access denied.'}`);
          setIsAuthModalOpen(true);
          return;
        }
        clearOtpSessionVerified(user.uid);
        const profile = await syncUserProfile(user);
        setPendingAuthProfile(profile);
        setAuthModalStep(profile.hasLocalPassword !== true ? 'create-password' : 'otp');
        setIsAuthModalOpen(true);
      })
      .catch(() => {
        clearGoogleRedirectPending();
      });
  }, []);

  // Firebase Auth Observer
  useEffect(() => {
    const unsubscribe = auth.onAuthStateChanged(async (user) => {
      try {
        if (!user) {
          setCurrentUser(null);
          setUserProfile(null);
          return;
        }
        const cleanEmail = (user.email || '').trim().toLowerCase();
        const blockStatus = await checkEmailBlocked(cleanEmail);
        if (blockStatus.blocked) {
          clearOtpSessionVerified(user.uid);
          await signOut(auth);
          setCurrentUser(null);
          setUserProfile(null);
          setAuthExternalError(`Account blocked: ${blockStatus.reason || 'Access denied.'}`);
          setIsAuthModalOpen(true);
          return;
        }
        const profile = await syncUserProfile(user);
        if (isAuthModalOpenRef.current && !hasOtpSessionVerified(user.uid)) {
          setCurrentUser(null);
          setUserProfile(null);
          return;
        }
        if (!isAdminEmail(cleanEmail)) {
          if (profile.hasLocalPassword !== true) {
            setCurrentUser(null);
            setUserProfile(null);
            setPendingAuthProfile(profile);
            setAuthModalStep('create-password');
            setIsAuthModalOpen(true);
            return;
          }
          if (profile.otpVerified !== true || profile.status !== 'active') {
            setCurrentUser(null);
            setUserProfile(null);
            setPendingAuthProfile(profile);
            setAuthModalStep('otp');
            setIsAuthModalOpen(true);
            return;
          }
        } else {
          markOtpSessionVerified(user.uid);
        }
        setCurrentUser(user);
        setUserProfile(profile);
      } finally {
        setAuthInitialized(true);
      }
    });
    return () => unsubscribe();
  }, []);

  // Live Site Settings
  useEffect(() => {
    const unsubscribe = subscribeSiteSettings((newSettings) => {
      setSiteSettings(newSettings);
    });
    return () => unsubscribe();
  }, []);

  // Initial data load
  useEffect(() => {
    fetchMatches();
    fetchOptionalCounts();
  }, [fetchMatches, fetchOptionalCounts]);

  // Load report once per selectedMatchId
  useEffect(() => {
    if (!selectedMatchId || lastLoadedMatchIdRef.current === selectedMatchId) return;
    lastLoadedMatchIdRef.current = selectedMatchId;
    loadFullMatchReport(selectedMatchId, false);
  }, [selectedMatchId, loadFullMatchReport]);

  // Visibility-safe polling every 60s
  useEffect(() => {
    const timer = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        fetchMatches();
      }
    }, 60000);
    return () => clearInterval(timer);
  }, [fetchMatches]);

  const handleRefresh = async () => {
    setTesting(true);
    lastLoadedMatchIdRef.current = null;
    await Promise.all([fetchMatches(), fetchOptionalCounts()]);
    if (selectedMatchId) {
      lastLoadedMatchIdRef.current = selectedMatchId;
      await loadFullMatchReport(selectedMatchId, false);
    }
    setTesting(false);
  };

  const renderCrest = (logoUrl: string | null, teamName: string, sizeClass = 'w-7 h-7') => {
    if (logoUrl) {
      return <img src={logoUrl} alt={teamName} className={`${sizeClass} object-contain shrink-0`} loading="lazy" />;
    }
    return <Shield className="w-6 h-6 text-zinc-500 shrink-0" />;
  };

  return (
    <div
      style={{
        backgroundColor: siteSettings.theme.backgroundColor || '#09090b',
        color: siteSettings.theme.textColor || '#f4f4f5',
      }}
      className="min-h-screen flex flex-col font-sans selection:bg-emerald-500 selection:text-zinc-950"
    >
      {siteSettings.header.showAnnouncement && (
        <div className="border-b border-emerald-500/20 bg-emerald-500/10 text-emerald-400 px-4 py-2 text-center text-xs font-semibold">
          {siteSettings.header.announcementText}
        </div>
      )}

      <header
        style={{ backgroundColor: siteSettings.theme.headerBg || '#09090b' }}
        className="border-b border-zinc-800 sticky top-0 z-40 px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-3"
      >
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-9 h-9 rounded-xl bg-emerald-500 flex items-center justify-center shrink-0">
            <Trophy className="w-5 h-5 text-zinc-950" />
          </div>
          <div className="min-w-0">
            <h1 className="text-base sm:text-lg font-bold text-white truncate">
              {siteSettings.header.brandName}
            </h1>
            <p className="hidden sm:block text-xs text-zinc-400 truncate">
              Live scores, fixtures &amp; AI football intelligence ({matchesData.timezone})
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleRefresh}
            disabled={testing}
            className="flex items-center gap-1.5 bg-emerald-500 hover:bg-emerald-400 text-zinc-950 font-bold px-3.5 py-2 rounded-xl text-xs transition"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${testing ? 'animate-spin' : ''}`} />
            <span>{testing ? 'Refreshing...' : 'Refresh'}</span>
          </button>

          <button
            type="button"
            onClick={() => setIsSavedSlipsModalOpen(true)}
            className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-xs font-semibold text-zinc-200"
          >
            <Receipt className="w-3.5 h-3.5 text-emerald-400" />
            <span className="hidden md:inline">Saved Slips</span>
          </button>

          {currentUser ? (
            <div className="flex items-center gap-2">
              {isAdmin && (
                <button
                  type="button"
                  onClick={() => setActiveTab('admin')}
                  className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-emerald-500/15 border border-emerald-500/40 text-emerald-300 text-xs font-bold"
                >
                  <Sliders className="w-3.5 h-3.5" />
                  <span>Admin</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  clearOtpSessionVerified(currentUser?.uid);
                  if (activeTab === 'admin') setActiveTab('live-centre');
                  signOut(auth);
                }}
                className="p-2 rounded-xl text-zinc-400 hover:text-white hover:bg-zinc-900"
                title="Sign Out"
                aria-label="Sign Out"
              >
                <LogOut className="w-4 h-4" />
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => {
                setAuthExternalError(null);
                setAuthModalStep('auth');
                setAuthInitialTab('signin');
                setIsAuthModalOpen(true);
              }}
              className="flex items-center gap-1.5 bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-white font-bold px-3.5 py-2 rounded-xl text-xs"
            >
              <LogIn className="w-3.5 h-3.5 text-emerald-400" />
              <span>Sign In</span>
            </button>
          )}
        </div>
      </header>

      <div className="flex-1 flex flex-col md:flex-row">
        <aside className="w-full md:w-64 bg-zinc-950/60 border-r border-zinc-800 p-4 space-y-1 shrink-0">
          {[
            { id: 'live-centre', label: 'Live Match Centre', icon: Radio, count: matchesData.counts.live },
            { id: 'fixtures', label: 'Fixtures & Live Scores', icon: Database, count: matchesData.counts.all },
            { id: 'ticket-generator', label: 'Ticket Generator', icon: Ticket, count: oddsCounts.today || undefined },
            { id: 'sofascore-live', label: 'Match Centre', icon: Activity },
            { id: 'predictions', label: 'Match Reports', icon: Zap },
            { id: 'diagnostic', label: 'Diagnostics', icon: Terminal },
            ...(isAdmin ? [{ id: 'admin', label: 'Admin Dashboard', icon: Sliders }] : []),
          ].map((tab: any) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`w-full flex items-center justify-between px-3.5 py-2.5 rounded-xl text-sm font-medium transition ${
                  active
                    ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30'
                    : 'text-zinc-400 hover:text-zinc-100 hover:bg-zinc-900/70'
                }`}
              >
                <span className="flex items-center gap-2.5 truncate">
                  <Icon className="w-4 h-4 shrink-0" />
                  <span className="truncate">{tab.label}</span>
                </span>
                {tab.count > 0 && (
                  <span className="bg-emerald-500 text-zinc-950 font-bold text-[10px] px-2 py-0.5 rounded-full">
                    {tab.count}
                  </span>
                )}
              </button>
            );
          })}
        </aside>

        <main className="flex-1 p-5 sm:p-8 space-y-6 overflow-y-auto">
          {siteSettings.landingSections.showHeroBanner && activeTab !== 'admin' && (
            <section className="rounded-3xl border border-zinc-800 bg-zinc-900/70 p-6 space-y-3">
              <span className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-400 uppercase">
                <Sparkles className="w-3.5 h-3.5" />
                {siteSettings.hero.badgeText}
              </span>
              <h2 className="text-2xl font-extrabold text-white">{siteSettings.hero.headline}</h2>
              <p className="text-sm text-zinc-300 max-w-2xl">{siteSettings.hero.subheadline}</p>
            </section>
          )}

          {adminRestrictedNotice && (
            <div className="bg-rose-500/10 border border-rose-500/30 rounded-2xl px-4 py-3 flex items-center justify-between text-xs text-rose-200">
              <span className="flex items-center gap-2">
                <ShieldAlert className="w-4 h-4 text-rose-400" />
                {adminRestrictedNotice}
              </span>
              <button type="button" onClick={() => setAdminRestrictedNotice(null)} className="font-bold">
                Dismiss
              </button>
            </div>
          )}

          {connectionError && (
            <div className="bg-amber-500/10 border border-amber-500/30 rounded-2xl px-4 py-3 flex items-center justify-between text-xs text-amber-200">
              <span className="flex items-center gap-2">
                <AlertCircle className="w-4 h-4 text-amber-400" />
                {connectionError}
              </span>
              <button type="button" onClick={handleRefresh} className="font-bold underline">
                Retry
              </button>
            </div>
          )}

          {(activeTab === 'live-centre' || activeTab === 'fixtures') && (
            <section className="space-y-4">
              <div className="flex flex-wrap gap-2">
                {(['today', 'live', 'tomorrow', 'upcoming', 'finished', 'all'] as FixtureScope[]).map((scope) => (
                  <button
                    key={scope}
                    type="button"
                    onClick={() => setFixtureScope(scope)}
                    className={`px-3.5 py-2 rounded-xl text-xs font-bold capitalize ${
                      fixtureScope === scope
                        ? 'bg-emerald-500 text-zinc-950'
                        : 'bg-zinc-900 text-zinc-300 border border-zinc-800'
                    }`}
                  >
                    {scope}
                  </button>
                ))}
              </div>

              {loadingMatches && matchesData.matches.length === 0 ? (
                <div className="bg-zinc-900/60 border border-zinc-800 rounded-2xl p-10 text-center text-sm text-zinc-400">
                  Loading matches...
                </div>
              ) : matchesData.matches.length === 0 ? (
                <div className="bg-zinc-900/60 border border-zinc-800 rounded-2xl p-10 text-center text-sm text-zinc-400">
                  No matches found for this filter.
                </div>
              ) : (
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  {matchesData.matches.map((m: any) => (
                    <div
                      key={m.id}
                      onClick={() => openMatchDetailsModal(m)}
                      className="cursor-pointer rounded-2xl p-4 bg-zinc-900/80 border border-zinc-800 hover:border-emerald-500/40 space-y-2.5"
                    >
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-bold text-emerald-400">{m.competition || 'Football'}</span>
                        <span className="font-mono text-zinc-400">{m.status || 'PRE'}</span>
                      </div>
                      <div className="grid grid-cols-3 items-center gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          {renderCrest(m.homeLogo, m.homeTeam, 'w-6 h-6')}
                          <span className="font-bold text-white text-sm truncate">{m.homeTeam}</span>
                        </div>
                        <div className="text-center font-mono text-lg font-extrabold text-white bg-zinc-950 py-1.5 rounded-xl border border-zinc-800">
                          {m.homeScore ?? 0} - {m.awayScore ?? 0}
                        </div>
                        <div className="flex items-center justify-end gap-2 min-w-0 text-right">
                          <span className="font-bold text-white text-sm truncate">{m.awayTeam}</span>
                          {renderCrest(m.awayLogo, m.awayTeam, 'w-6 h-6')}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}

          <div className={activeTab === 'ticket-generator' ? 'block' : 'hidden'}>
            <TicketGeneratorSection
              counts={oddsCounts}
              allCompetitions={allCompetitions}
              currentUser={currentUser}
              onRequireAuth={() => {
                setAuthInitialTab('signin');
                setIsAuthModalOpen(true);
              }}
              renderCrest={renderCrest}
              fetchJsonWithRetry={fetchJsonWithRetry}
            />
          </div>

          {activeTab === 'sofascore-live' && (
            <section className="bg-zinc-900/80 border border-zinc-800 rounded-2xl p-6 space-y-4">
              <div className="flex items-center justify-between gap-3">
                <h2 className="text-xl font-bold text-white">Match Centre</h2>
                <select
                  value={selectedCompetition}
                  onChange={(e) => setSelectedCompetition(e.target.value)}
                  className="bg-zinc-950 border border-zinc-800 rounded-xl px-3 py-2 text-xs text-white"
                >
                  <option value="eng.1">English Premier League</option>
                  <option value="esp.1">La Liga</option>
                  <option value="ita.1">Serie A</option>
                </select>
              </div>
              <a
                href="https://www.sofascore.com/"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 text-xs text-emerald-400 hover:underline"
              >
                <span>Open Sofascore</span>
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            </section>
          )}

          {activeTab === 'predictions' && (
            <section className="bg-zinc-900/80 border border-zinc-800 rounded-2xl p-6 space-y-3">
              <h2 className="text-xl font-bold text-white">Match Report</h2>
              {loadingReport ? (
                <p className="text-xs text-zinc-400">Loading report...</p>
              ) : reportError ? (
                <p className="text-xs text-rose-300">{reportError}</p>
              ) : fullReport ? (
                <pre className="text-xs text-zinc-300 overflow-x-auto">
                  {JSON.stringify(fullReport.fixture || fullReport, null, 2)}
                </pre>
              ) : (
                <p className="text-xs text-zinc-400">Select a match to inspect its report.</p>
              )}
            </section>
          )}

          {activeTab === 'diagnostic' && (
            <section className="bg-zinc-900/80 border border-zinc-800 rounded-2xl p-6 space-y-2 text-xs font-mono text-zinc-300">
              <div>Total Matches: {matchesData.counts.all}</div>
              <div>Live: {matchesData.counts.live}</div>
              <div>Today ({matchesData.lagosToday || 'N/A'}): {matchesData.counts.today}</div>
              <div>Last Updated: {matchesData.lastUpdated || 'N/A'}</div>
            </section>
          )}

          {activeTab === 'admin' && isAdmin && (
            <AdminDashboard
              settings={siteSettings}
              onSettingsSaved={(newSettings) => setSiteSettings(newSettings)}
              userEmail={currentUser?.email || ADMIN_EMAIL}
            />
          )}
        </main>
      </div>

      <footer className="border-t border-zinc-800 py-6 px-6 text-xs text-zinc-400 flex flex-wrap items-center justify-between gap-4">
        <div>{siteSettings.footer.copyrightText}</div>
        <button
          type="button"
          onClick={() => setIsTermsModalOpen(true)}
          className="text-emerald-400 hover:underline flex items-center gap-1 font-semibold"
        >
          <FileText className="w-3 h-3" />
          <span>Terms &amp; Conditions</span>
        </button>
      </footer>

      <AuthModal
        isOpen={isAuthModalOpen}
        initialTab={authInitialTab}
        initialStep={authModalStep}
        pendingProfile={pendingAuthProfile}
        externalError={authExternalError}
        onClose={() => {
          setIsAuthModalOpen(false);
          setAuthModalStep('auth');
          setPendingAuthProfile(null);
          setAuthExternalError(null);
        }}
        onSuccess={(verifiedProfile) => {
          if (auth.currentUser) setCurrentUser(auth.currentUser);
          if (verifiedProfile) setUserProfile(verifiedProfile);
          setAdminRestrictedNotice(null);
          setIsAuthModalOpen(false);
          setAuthModalStep('auth');
          setPendingAuthProfile(null);
          setAuthExternalError(null);
        }}
      />

      <SavedSlipsModal
        isOpen={isSavedSlipsModalOpen}
        onClose={() => setIsSavedSlipsModalOpen(false)}
        userId={currentUser?.uid || ''}
      />

      <TermsModal isOpen={isTermsModalOpen} onClose={() => setIsTermsModalOpen(false)} />

      {detailsModalMatch && (
        <MatchDetailsModal
          match={detailsModalMatch}
          report={detailsModalReport}
          loading={loadingDetailsModal}
          onClose={() => {
            setDetailsModalMatch(null);
            setDetailsModalReport(null);
          }}
          renderCrest={renderCrest}
        />
      )}
    </div>
  );
}
