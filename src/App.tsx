import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  Trophy,
  Activity,
  RefreshCw,
  Zap,
  AlertCircle,
  CheckCircle2,
  XCircle,
  Terminal,
  ExternalLink,
  Filter,
  Database,
  Info,
  Shield,
  Clock,
  MapPin,
  Calendar,
  BarChart3,
  Target,
  Users,
  TrendingUp,
  Flag,
  Layers,
  Radio,
  Gauge,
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
  saveUserTicket,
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

interface LeagueInfo {
  id: string;
  name: string;
  country: string;
  sofascorePageUrl: string;
  sofascoreOfficialWidgetUrl: string;
}

interface CompetitionSummary {
  id: string;
  name: string;
  logo: string | null;
  count: number;
}

interface SofascoreCheck {
  leagueId: string;
  leagueName: string;
  officialWidgetUrl: string;
  sofascorePageUrl: string;
  embedAvailable: boolean;
  httpStatus: number | null;
  contentType: string | null;
  xFrameOptions: string | null;
  contentSecurityPolicy: string | null;
  serverHeader: string | null;
  responseSnippet: string | null;
  exactReason: string;
  checkedAt: string;
}

type FixtureScope = 'today' | 'live' | 'tomorrow' | 'upcoming' | 'finished' | 'all';

async function fetchJsonWithRetry<T = any>(
  url: string,
  options?: RequestInit,
  retries = 1,
  delayMs = 800
): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await fetch(url, options);
      if (res.status >= 502 && res.status <= 504 && attempt < retries) {
        await new Promise((resolve) => setTimeout(resolve, delayMs * (attempt + 1)));
        continue;
      }
      const rawText = await res.text();
      let parsed: any = null;
      try {
        parsed = rawText ? JSON.parse(rawText) : null;
      } catch {
        throw new Error(`Invalid JSON response from ${url} (HTTP ${res.status})`);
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
  throw lastError instanceof Error ? lastError : new Error('Failed to reach backend service.');
}

export default function App() {
  const initialIsAdminPath =
    typeof window !== 'undefined' && window.location.pathname.toLowerCase().startsWith('/admin');

  const [activeTab, setActiveTab] = useState<
    'live-centre' | 'fixtures' | 'ticket-generator' | 'sofascore-live' | 'predictions' | 'diagnostic' | 'admin'
  >('live-centre');
  const [connectionError, setConnectionError] = useState<string | null>(null);

  // User Authentication & Site Customizer state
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
  const [savingSlipFeedback, setSavingSlipFeedback] = useState<string | null>(null);

  const isAuthModalOpenRef = useRef(isAuthModalOpen);
  useEffect(() => {
    isAuthModalOpenRef.current = isAuthModalOpen;
  }, [isAuthModalOpen]);

  const isAdmin = Boolean(currentUser?.email && isAdminEmail(currentUser.email));
  const [fixtureScope, setFixtureScope] = useState<FixtureScope>('today');
  const [featuredLeagues, setFeaturedLeagues] = useState<LeagueInfo[]>([]);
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
    errors: string[];
    message: string | null;
    lastUpdated: string;
  }>({
    matches: [],
    total: 0,
    counts: { all: 0, live: 0, today: 0, tomorrow: 0, upcoming: 0, finished: 0, postponed: 0 },
    timezone: 'Africa/Lagos',
    lagosToday: '',
    lagosTomorrow: '',
    errors: [],
    message: null,
    lastUpdated: '',
  });
  const [loadingMatches, setLoadingMatches] = useState(false);

  // Filters
  const [dateFilter, setDateFilter] = useState('');
  const [compFilter, setCompFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState('ALL');

  // Sofascore Live Centre state
  const [selectedCompetition, setSelectedCompetition] = useState('eng.1');
  const [standingsData, setStandingsData] = useState<{
    standings: any[];
    source: string;
    lastUpdated: string | null;
  }>({ standings: [], source: '', lastUpdated: null });
  const [sofascoreMatches, setSofascoreMatches] = useState<any[]>([]);
  const [sofascoreCheck, setSofascoreCheck] = useState<SofascoreCheck | null>(null);
  const [checkingWidget, setCheckingWidget] = useState(false);
  const [iframeLoadError, setIframeLoadError] = useState(false);

  // Diagnostic & Sync state
  const [diagnostic, setDiagnostic] = useState<any>({});
  const [testing, setTesting] = useState(false);

  // Autonomous Analysis & Report state
  const [analysisIndex, setAnalysisIndex] = useState<{
    engine: string;
    dataVersion: string;
    lastAnalysisRun: string | null;
    totalAnalyzed: number;
    enrichedFixtures: number;
    items: any[];
  }>({
    engine: 'Autonomous Internal Poisson & Statistical Football Engine',
    dataVersion: '',
    lastAnalysisRun: null,
    totalAnalyzed: 0,
    enrichedFixtures: 0,
    items: [],
  });
  const [analysisScope, setAnalysisScope] = useState<'priority' | 'live' | 'today' | 'tomorrow' | 'upcoming'>('priority');
  const [selectedMatchId, setSelectedMatchId] = useState<string | null>(null);
  const [fullReport, setFullReport] = useState<any>(null);
  const [reportError, setReportError] = useState<string | null>(null);
  const [loadingReport, setLoadingReport] = useState(false);
  const lastRequestedReportIdRef = useRef<string | null>(null);

  // Live Match Centre state
  const [liveCentreData, setLiveCentreData] = useState<{
    liveMatches: any[];
    recentlyFinishedMatches: any[];
    upcomingMatches: any[];
    totalLive: number;
    totalRecentlyFinished: number;
    totalUpcoming: number;
    lastUpdated: string | null;
  }>({
    liveMatches: [],
    recentlyFinishedMatches: [],
    upcomingMatches: [],
    totalLive: 0,
    totalRecentlyFinished: 0,
    totalUpcoming: 0,
    lastUpdated: null,
  });
  const [loadingLiveCentre, setLoadingLiveCentre] = useState(false);
  const [liveFocusMatchId, setLiveFocusMatchId] = useState<string | null>(null);
  const [liveFocusReport, setLiveFocusReport] = useState<any>(null);
  const [loadingLiveFocus, setLoadingLiveFocus] = useState(false);
  const [detailsModalMatch, setDetailsModalMatch] = useState<any | null>(null);
  const [detailsModalReport, setDetailsModalReport] = useState<any | null>(null);
  const [loadingDetailsModal, setLoadingDetailsModal] = useState(false);

  // Live Odds & Target Odds Accumulator Builder state
  const [oddsMarketsData, setOddsMarketsData] = useState<{
    matches
