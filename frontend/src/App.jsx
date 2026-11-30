import React, { useState, useEffect, useCallback, useRef } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { Plus, DoorOpen } from 'lucide-react';
import {
  AnimatedCalendar,
  AnimatedShoppingCart,
  AnimatedTarget,
  AnimatedSettings,
} from './components/ui/icons';
import {
  currentUser,
  syncTelegramUser,
  syncUserTimezone,
  fetchDashboard,
  fetchGoals,
  fetchGroceries,
  fetchUserSettings,
  getCachedDashboard,
  getCachedGoals,
  getCachedGroceries,
  hapticFeedback,
  getLastUserActionTime,
  hasActivePendingMutations,
  reconcileDashboardWithPending,
  reconcileGoalsWithPending,
  reconcileGroceriesWithPending,
  isAuthenticated,
  isInsideTelegram,
  isTelegramIos,
  isDemoMode,
  setDemoMode,
  clearAuthSession,
  authenticateWithTelegramWebApp,
  getAppHomeUrl,
  wakeBackend,
  fetchActiveBeforeLeavingSession,
  startBeforeLeavingSession,
  toggleBeforeLeavingCheckItem,
  finishBeforeLeavingSession,
  getCachedActiveBeforeLeavingSession,
  setCachedActiveBeforeLeavingSession,
  clearCachedActiveBeforeLeavingSession,
} from './api';
import Mascot from './components/Mascot';
import TodayTab from './components/TodayTab';
import GoalsTab from './components/GoalsTab';
import GroceriesTab from './components/GroceriesTab';
import SettingsTab from './components/SettingsTab';
import QuickAddModal from './components/QuickAddModal';
import BeforeLeavingConfigModal from './components/BeforeLeavingConfigModal';
import BeforeLeavingActiveOverlay from './components/BeforeLeavingActiveOverlay';
import ProfileBubbleContextMenu from './components/ProfileBubbleContextMenu';
import LoginScreen from './components/LoginScreen';
import AuthCallback from './components/AuthCallback';
import IosPwaPrompt from './components/IosPwaPrompt';
import { initTheme } from './theme';

export class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, error: null };
  }
  static getDerivedStateFromError(error) {
    return { hasError: true, error };
  }
  componentDidCatch(error, errorInfo) {
    console.error('App ErrorBoundary caught error:', error, errorInfo);
  }
  render() {
    if (this.state.hasError) {
      return (
        <div style={{ padding: '60px 20px', textAlign: 'center', color: 'var(--text-primary)', fontFamily: 'sans-serif' }}>
          <div style={{ marginBottom: '16px', display: 'flex', justifyContent: 'center' }}>
            <Mascot state="sad" size={64} />
          </div>
          <h2 style={{ fontSize: '18px', fontWeight: 600, marginBottom: '8px' }}>Что-то пошло не так</h2>
          <div style={{ fontSize: '12px', color: 'var(--text-tertiary)', marginBottom: '20px', maxWidth: '300px', margin: '0 auto 20px' }}>
            {this.state.error?.message || 'Произошла ошибка при отображении интерфейса.'}
          </div>
          <button
            onClick={() => window.location.reload()}
            style={{
              padding: '10px 20px',
              borderRadius: '8px',
              border: 'none',
              background: '#ffffff',
              color: '#000000',
              fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            Перезагрузить приложение
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

export default function App() {
  const [userProfile, setUserProfile] = useState(() => syncTelegramUser());
  const [authed, setAuthed] = useState(() => isAuthenticated());
  const [isCallbackRoute, setIsCallbackRoute] = useState(() => {
    // Mini App launched with #tgWebAppData should never be treated as an OAuth callback
    if (typeof window !== 'undefined' && window.location.hash && window.location.hash.includes('tgWebAppData')) {
      return false;
    }
    const isCallback = (
      window.location.pathname.includes('/auth/callback') ||
      new URLSearchParams(window.location.search).has('code') ||
      (new URLSearchParams(window.location.search).has('hash') && new URLSearchParams(window.location.search).has('id')) ||
      window.location.hash.includes('tgAuthResult') ||
      window.location.hash.includes('code=')
    );
    if (isCallback && isAuthenticated()) {
      window.history.replaceState({}, document.title, getAppHomeUrl());
      return false;
    }
    return isCallback;
  });
  const [tgAuthStatus, setTgAuthStatus] = useState(() => {
    if (isInsideTelegram() && !isAuthenticated()) {
      return 'authenticating';
    }
    return 'idle';
  });
  const [tgAuthError, setTgAuthError] = useState(null);
  const [activeTab, setActiveTab] = useState('today');
  // Initialize synchronously with cached data for instant 0ms load
  const [dashboardData, setDashboardData] = useState(() => getCachedDashboard());
  const [goalsData, setGoalsData] = useState(() => getCachedGoals());
  const [groceriesData, setGroceriesData] = useState(() => getCachedGroceries());
  const [isLoading, setIsLoading] = useState(!getCachedDashboard());
  const [isSyncing, setIsSyncing] = useState(false);
  const [isInitialLoading, setIsInitialLoading] = useState(() => !getCachedDashboard() && !getCachedGoals() && !getCachedGroceries());
  const [warmupTimerElapsed, setWarmupTimerElapsed] = useState(false);
  const [isQuickAddOpen, setIsQuickAddOpen] = useState(false);
  const isQuickAddOpenRef = useRef(isQuickAddOpen);
  isQuickAddOpenRef.current = isQuickAddOpen;
  const [quickAddOptions, setQuickAddOptions] = useState(null);
  const [mascotMood, setMascotMood] = useState('idle');
  const [avatarError, setAvatarError] = useState(false);
  const [tabSwitchTrigger, setTabSwitchTrigger] = useState(0);
  const [hoveredTab, setHoveredTab] = useState(null);

  // Before Leaving («Перед выходом») state (Milestones 2 & 3)
  const [isTgIos, setIsTgIos] = useState(() => isTelegramIos());
  const [isBeforeLeavingConfigOpen, setIsBeforeLeavingConfigOpen] = useState(false);
  const [isProfileMenuOpen, setIsProfileMenuOpen] = useState(false);
  const [activeBeforeLeavingSession, setActiveBeforeLeavingSession] = useState(() =>
    getCachedActiveBeforeLeavingSession()
  );
  const [isBeforeLeavingActive, setIsBeforeLeavingActive] = useState(() =>
    Boolean(getCachedActiveBeforeLeavingSession()?.is_active)
  );
  const [isFinishingBeforeLeaving, setIsFinishingBeforeLeaving] = useState(false);

  const lastFetchedRef = useRef(0);
  const isFetchingRef = useRef(false);
  const latestFetchIdRef = useRef(0);
  const coldStartRetryRef = useRef(0);

  const loadData = useCallback(async (forceFullLoading = false, silent = false, isInitial = false) => {
    const now = Date.now();
    // Prevent background fetches if user recently clicked a toggle or mutations are pending (except for initial or forced load)
    if (!forceFullLoading && !isInitial && (now - getLastUserActionTime() < 4000 || hasActivePendingMutations())) {
      return;
    }
    if (isFetchingRef.current || (!forceFullLoading && !isInitial && now - lastFetchedRef.current < 2500)) {
      return;
    }

    const currentFetchId = ++latestFetchIdRef.current;
    isFetchingRef.current = true;
    lastFetchedRef.current = now;

    if (forceFullLoading || !dashboardData) {
      setIsLoading(true);
    }
    if (!silent) {
      setIsSyncing(true);
    }

    const timer = setTimeout(() => {
      setWarmupTimerElapsed(true);
    }, 2500);

    try {
      const [dash, goals, groceries] = await Promise.all([
        fetchDashboard(),
        fetchGoals(),
        fetchGroceries(),
        fetchUserSettings().catch(() => null),
      ]);

      // If a newer fetch was launched, discard this stale response
      if (currentFetchId !== latestFetchIdRef.current) {
        return;
      }

      if (dash) {
        const reconciledDash = reconcileDashboardWithPending(dash);
        setDashboardData(reconciledDash);
      }
      if (goals) {
        const reconciledGoals = reconcileGoalsWithPending(goals);
        setGoalsData(reconciledGoals);
      }
      if (groceries) {
        const reconciledGroceries = reconcileGroceriesWithPending(groceries);
        setGroceriesData(reconciledGroceries);
      }

      // Check active Before Leaving session
      fetchActiveBeforeLeavingSession()
        .then((session) => {
          if (session && session.is_active) {
            setActiveBeforeLeavingSession(session);
            setIsBeforeLeavingActive(true);
            setCachedActiveBeforeLeavingSession(session);
          } else {
            setActiveBeforeLeavingSession(null);
            setIsBeforeLeavingActive(false);
            clearCachedActiveBeforeLeavingSession();
          }
        })
        .catch(() => {});

      // Check if day is completed to celebrate
      if (dash && dash.total_count > 0 && dash.completed_count === dash.total_count) {
        setMascotMood('done');
      } else {
        setMascotMood('idle');
      }

      // Auto-retry cold start if server has not responded yet (e.g. Render waking up)
      if (typeof window !== 'undefined' && window.__tasker_server_connected) {
        coldStartRetryRef.current = 0;
      } else if (isInitial && coldStartRetryRef.current < 8) {
        coldStartRetryRef.current++;
        setTimeout(() => {
          loadData(false, true, true);
        }, 3500);
      }
    } catch (e) {
      console.error('Error loading data:', e);
      if (isInitial && coldStartRetryRef.current < 8) {
        coldStartRetryRef.current++;
        setTimeout(() => {
          loadData(false, true, true);
        }, 3500);
      }
    } finally {
      clearTimeout(timer);
      setWarmupTimerElapsed(false);
      setIsLoading(false);
      setIsSyncing(false);
      setIsInitialLoading(false);
      isFetchingRef.current = false;
    }
  }, [dashboardData]);

  const handleStartBeforeLeaving = useCallback(async (opts = {}) => {
    hapticFeedback('medium');
    if (activeBeforeLeavingSession && activeBeforeLeavingSession.is_active && !opts?.openConfig) {
      setIsBeforeLeavingActive(true);
      return;
    }
    if (opts?.startDirectly) {
      const res = await startBeforeLeavingSession({ reset: true });
      if (res && res.id) {
        setActiveBeforeLeavingSession(res);
        setIsBeforeLeavingActive(true);
        setCachedActiveBeforeLeavingSession(res);
      } else {
        setIsBeforeLeavingConfigOpen(true);
      }
      return;
    }
    setIsBeforeLeavingConfigOpen(true);
  }, [activeBeforeLeavingSession]);

  const handleToggleBeforeLeavingItem = useCallback(async (itemId, isChecked) => {
    hapticFeedback('selection');
    let originalChecked = false;
    let targetChecked = false;

    // Granular optimistic local update
    setActiveBeforeLeavingSession((prev) => {
      if (!prev || !prev.items) return prev;
      const item = prev.items.find((i) => i.id === itemId);
      if (!item) return prev;
      originalChecked = item.is_checked;
      targetChecked = isChecked !== undefined ? isChecked : !item.is_checked;

      const newItems = prev.items.map((i) =>
        i.id === itemId
          ? { ...i, is_checked: targetChecked, checked_at: targetChecked ? new Date().toISOString() : null }
          : i
      );
      const newCompleted = newItems.filter((i) => Boolean(i.is_checked)).length;
      const optimistic = {
        ...prev,
        items: newItems,
        completed_count: newCompleted,
        is_all_completed: newItems.length > 0 && newCompleted === newItems.length,
      };
      setCachedActiveBeforeLeavingSession(optimistic);
      return optimistic;
    });

    try {
      const res = await toggleBeforeLeavingCheckItem(itemId, targetChecked);
      if (res && res.id) {
        setActiveBeforeLeavingSession((prev) => {
          if (!prev) return res;
          const serverItemMap = new Map(res.items.map((i) => [i.id, i]));
          const mergedItems = prev.items.map((localItem) => {
            if (localItem.id === itemId) {
              return serverItemMap.get(itemId) || localItem;
            }
            return localItem;
          });
          const completedCount = mergedItems.filter((i) => Boolean(i.is_checked)).length;
          const merged = {
            ...res,
            items: mergedItems,
            completed_count: completedCount,
            is_all_completed: mergedItems.length > 0 && completedCount === mergedItems.length,
          };
          setCachedActiveBeforeLeavingSession(merged);
          return merged;
        });
        if (res.is_all_completed) {
          hapticFeedback('success');
        }
      } else {
        throw new Error(res?.error || 'Failed to toggle check item');
      }
    } catch (err) {
      console.error('Error toggling check item:', err);
      hapticFeedback('error');
      // Granular Rollback: revert ONLY target itemId
      setActiveBeforeLeavingSession((prev) => {
        if (!prev || !prev.items) return prev;
        const rolledBackItems = prev.items.map((i) =>
          i.id === itemId
            ? { ...i, is_checked: originalChecked, checked_at: originalChecked ? i.checked_at : null }
            : i
        );
        const rolledBackCompleted = rolledBackItems.filter((i) => Boolean(i.is_checked)).length;
        const rolledBack = {
          ...prev,
          items: rolledBackItems,
          completed_count: rolledBackCompleted,
          is_all_completed: rolledBackItems.length > 0 && rolledBackCompleted === rolledBackItems.length,
        };
        setCachedActiveBeforeLeavingSession(rolledBack);
        return rolledBack;
      });
      throw err;
    }
  }, []);

  const handleFinishBeforeLeavingSession = useCallback(async () => {
    if (isFinishingBeforeLeaving) return;
    setIsFinishingBeforeLeaving(true);
    hapticFeedback('success');

    try {
      const res = await finishBeforeLeavingSession();
      if (res && (!res.is_active || !res.error)) {
        setActiveBeforeLeavingSession(null);
        setIsBeforeLeavingActive(false);
        clearCachedActiveBeforeLeavingSession();

        if (typeof window !== 'undefined' && window.Telegram?.WebApp) {
          const tg = window.Telegram.WebApp;
          try {
            tg.disableClosingConfirmation?.();
            tg.enableVerticalSwipes?.();
          } catch {}
        }

        setMascotMood('done');
        setTimeout(() => setMascotMood('idle'), 3500);
        loadData(false, true);
      } else {
        throw new Error(res?.error || 'Failed to finish session');
      }
    } catch (err) {
      console.error('Error finishing before-leaving session:', err);
      hapticFeedback('error');
      throw err;
    } finally {
      setIsFinishingBeforeLeaving(false);
    }
  }, [isFinishingBeforeLeaving, loadData]);

  const handleLoginSuccess = useCallback((user) => {
    setAuthed(true);
    setIsCallbackRoute(false);
    setUserProfile({ ...syncTelegramUser() });
    window.history.replaceState({}, document.title, getAppHomeUrl());
  }, []);

  const handleAuthCancel = useCallback(() => {
    setIsCallbackRoute(false);
    setAuthed(isAuthenticated());
  }, []);

  const handleEnterDemo = useCallback(() => {
    setDemoMode(true);
    setAuthed(true);
    setUserProfile({ ...syncTelegramUser() });
  }, []);

  const handleExitDemo = useCallback(() => {
    setDemoMode(false);
    clearAuthSession();
    setAuthed(false);
    setUserProfile({ ...syncTelegramUser() });
  }, []);

  const handleCloseQuickAdd = useCallback(() => {
    setIsQuickAddOpen(false);
    setQuickAddOptions(null);
  }, []);

  useEffect(() => {
    // Initialize Telegram WebApp
    if (typeof window !== 'undefined' && window.Telegram?.WebApp) {
      const tg = window.Telegram.WebApp;
      tg.ready();
      tg.expand();
      try {
        tg.enableClosingConfirmation();
      } catch (_) {
        // Not all clients support
      }
      try {
        if (typeof tg.disableVerticalSwipes === 'function') {
          tg.disableVerticalSwipes();
        }
      } catch (_) {
        // Telegram Bot API < 7.7
      }

      // Synchronously resolve user profile from Telegram context
      const immediateTgUser = syncTelegramUser();
      setUserProfile({ ...immediateTgUser });

      if (tg.initData) {
        setTgAuthStatus('authenticating');
        setTgAuthError(null);
        authenticateWithTelegramWebApp(tg.initData)
          .then((res) => {
            const updatedProfile = syncTelegramUser();
            setUserProfile({ ...updatedProfile });
            if (res?.access_token) {
              setTgAuthStatus('success');
              setAuthed(true);
              loadData(true, false, true);
            } else if (tg.initDataUnsafe?.user || updatedProfile.id > 0) {
              setTgAuthStatus('success');
              setAuthed(true);
              loadData(true, false, true);
            } else {
              setTgAuthStatus('failed');
              setTgAuthError('Не получен токен сессии от сервера');
            }
          })
          .catch((err) => {
            console.warn('Telegram WebApp auth error:', err);
            const updatedProfile = syncTelegramUser();
            setUserProfile({ ...updatedProfile });
            if (tg.initDataUnsafe?.user || updatedProfile.id > 0) {
              setTgAuthStatus('success');
              setAuthed(true);
              loadData(true, false, true);
            } else {
              setTgAuthStatus('failed');
              setTgAuthError(err.message || 'Ошибка валидации Telegram WebApp');
            }
          });
      } else if (isInsideTelegram()) {
        const updatedProfile = syncTelegramUser();
        setUserProfile({ ...updatedProfile });
        setTgAuthStatus('success');
        setAuthed(true);
        loadData(true, false, true);
      }

      const updateTelegramMetrics = () => {
        try {
          const isFullscreen = Boolean(tg.isFullscreen);
          if (isFullscreen) {
            document.documentElement.classList.add('is-tg-fullscreen');
            document.body.classList.add('is-tg-fullscreen');
          } else {
            document.documentElement.classList.remove('is-tg-fullscreen');
            document.body.classList.remove('is-tg-fullscreen');
          }

          const isIOS =
            tg.platform === 'ios' ||
            /iPad|iPhone|iPod/.test(navigator.userAgent || '') ||
            (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

          if (isIOS) {
            document.documentElement.classList.add('is-ios');
            document.body.classList.add('is-ios');
          } else {
            document.documentElement.classList.remove('is-ios');
            document.body.classList.remove('is-ios');
          }
          setIsTgIos(isTelegramIos());

          const rawSafeTop = tg.safeAreaInset?.top ?? 0;
          const contentSafeTop = tg.contentSafeAreaInset?.top ?? rawSafeTop;
          const safeTop = contentSafeTop;
          const safeBottom = tg.contentSafeAreaInset?.bottom ?? tg.safeAreaInset?.bottom ?? 0;
          const safeLeft = tg.contentSafeAreaInset?.left ?? tg.safeAreaInset?.left ?? 0;
          const safeRight = tg.contentSafeAreaInset?.right ?? tg.safeAreaInset?.right ?? 0;

          document.documentElement.style.setProperty('--tg-raw-safe-top', `${rawSafeTop}px`);
          document.documentElement.style.setProperty('--tg-content-safe-top', `${contentSafeTop}px`);
          document.documentElement.style.setProperty('--tg-safe-top', `${safeTop}px`);
          document.documentElement.style.setProperty('--tg-safe-bottom', `${safeBottom}px`);
          document.documentElement.style.setProperty('--tg-safe-left', `${safeLeft}px`);
          document.documentElement.style.setProperty('--tg-safe-right', `${safeRight}px`);
        } catch (_) {}
      };

      updateTelegramMetrics();
      try {
        tg.onEvent('safeAreaChanged', updateTelegramMetrics);
        tg.onEvent('contentSafeAreaChanged', updateTelegramMetrics);
        tg.onEvent('fullscreenChanged', updateTelegramMetrics);
        tg.onEvent('viewportChanged', updateTelegramMetrics);
      } catch (_) {}
    }

    // Initialize Theme
    initTheme();

    // Immediately trigger non-blocking Render backend warmup from GitHub Pages CDN
    wakeBackend().catch(() => {});

    if (isAuthenticated()) {
      syncUserTimezone();
      loadData(false, false, true);
    }
  }, []);

  useEffect(() => {
    if (authed) {
      syncUserTimezone();
      loadData(false, false, true);
    }
  }, [authed]);

  // Global desktop keyboard shortcuts
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (isBeforeLeavingActive) return;
      if (['c', 'n', 'с', 'т'].includes(e.key.toLowerCase())) {
        const target = e.target;
        const isInput = target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable);
        if (!isInput && !isQuickAddOpen) {
          e.preventDefault();
          setQuickAddOptions({
            initialCategory: activeTab === 'groceries' ? 'grocery' : activeTab === 'goals' ? 'goal' : 'one_time',
          });
          setIsQuickAddOpen(true);
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isQuickAddOpen, activeTab, isBeforeLeavingActive]);

  // Smart auto-refresh: visibility change, window focus, Telegram WebApp viewport change, and periodic polling
  useEffect(() => {
    const handleSyncOnResume = () => {
      // Do not interrupt active recording, modal interactions, or recent user actions
      if (isQuickAddOpenRef.current) return;
      if (Date.now() - getLastUserActionTime() < 4000) return;
      if (hasActivePendingMutations()) return;
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        const timeSince = Date.now() - lastFetchedRef.current;
        if (timeSince > 4000) {
          loadData(false, true);
        }
      }
    };

    const handleWindowFocus = () => {
      if (isQuickAddOpenRef.current) return;
      if (Date.now() - getLastUserActionTime() < 4000) return;
      if (hasActivePendingMutations()) return;
      const timeSince = Date.now() - lastFetchedRef.current;
      if (timeSince > 4000) {
        loadData(false, true);
      }
    };

    document.addEventListener('visibilitychange', handleSyncOnResume);
    window.addEventListener('focus', handleWindowFocus);

    if (typeof window !== 'undefined' && window.Telegram?.WebApp) {
      try {
        window.Telegram.WebApp.onEvent('viewportChanged', handleSyncOnResume);
      } catch (_) {}
    }

    // Background polling every 18 seconds while document is visible
    const pollInterval = setInterval(() => {
      if (isQuickAddOpenRef.current) return;
      if (Date.now() - getLastUserActionTime() < 4000) return;
      if (hasActivePendingMutations()) return;
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        loadData(false, true);
      }
    }, 18000);

    return () => {
      document.removeEventListener('visibilitychange', handleSyncOnResume);
      window.removeEventListener('focus', handleWindowFocus);
      clearInterval(pollInterval);
      if (typeof window !== 'undefined' && window.Telegram?.WebApp) {
        try {
          window.Telegram.WebApp.offEvent('viewportChanged', handleSyncOnResume);
        } catch (_) {}
      }
    };
  }, [loadData]);

  const handleTaskCelebration = () => {
    // Trigger mascot happy reaction
    setMascotMood('happy');
    setTimeout(() => {
      // Revert to done if day completed or idle
      if (dashboardData && dashboardData.total_count > 0 && (dashboardData.completed_count + 1) >= dashboardData.total_count) {
        setMascotMood('done');
      } else {
        setMascotMood('idle');
      }
    }, 2500);
  };

  const handleTabSwitch = (tab) => {
    if (isBeforeLeavingActive) {
      return;
    }
    hapticFeedback('selection');
    setActiveTab(tab);
    setTabSwitchTrigger((prev) => prev + 1);
    // Silent auto-refresh on tab switch if last fetch was > 4 seconds ago
    if (Date.now() - lastFetchedRef.current > 4000) {
      loadData(false, true);
    }
  };

  const overdueCount = dashboardData?.overdue_tasks?.length || 0;
  const unboughtGroceriesCount = groceriesData?.active_items?.length || 0;
  const tabIndex = Math.max(0, ['today', 'groceries', 'goals', 'settings'].indexOf(activeTab));

  // Format header date
  const todayFormatted = new Intl.DateTimeFormat('ru-RU', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  }).format(new Date());

  const handlePillRefresh = useCallback(async () => {
    if (isSyncing || isFetchingRef.current) return;
    hapticFeedback('light');
    try {
      await loadData(true);
      hapticFeedback('success');
    } catch (_) {
      hapticFeedback('error');
    }
  }, [isSyncing, loadData]);

  if (isCallbackRoute) {
    return (
      <ErrorBoundary>
        <AuthCallback
          onLoginSuccess={handleLoginSuccess}
          onCancel={handleAuthCancel}
        />
      </ErrorBoundary>
    );
  }

  if (!authed) {
    if (isInsideTelegram() && (tgAuthStatus === 'authenticating' || tgAuthStatus === 'failed')) {
      return (
        <ErrorBoundary>
          <div className="login-screen-wrapper">
            <div className="login-screen-glow" />
            <motion.div
              className="login-screen-card text-center"
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              transition={{ duration: 0.3 }}
              style={{ maxWidth: 420 }}
            >
              <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 20 }}>
                <Mascot
                  state={tgAuthStatus === 'failed' ? 'sad' : 'thinking'}
                  size={76}
                  interactive={false}
                />
              </div>

              {tgAuthStatus === 'authenticating' ? (
                <>
                  <h1 className="login-screen-title" style={{ fontSize: '1.35rem', marginBottom: 8 }}>
                    Вход через Telegram...
                  </h1>
                  <p className="login-screen-subtitle" style={{ fontSize: '0.88rem', marginBottom: 24 }}>
                    Инициализация и проверка защищенной сессии Mini App
                  </p>
                  <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', gap: 10 }}>
                    <div className="skeleton" style={{ width: 44, height: 6, borderRadius: 3 }} />
                    <div className="skeleton" style={{ width: 64, height: 6, borderRadius: 3 }} />
                    <div className="skeleton" style={{ width: 44, height: 6, borderRadius: 3 }} />
                  </div>
                </>
              ) : (
                <>
                  <h1 className="login-screen-title" style={{ fontSize: '1.35rem', marginBottom: 8, color: 'var(--accent-red, #ef4444)' }}>
                    Сбой входа в Telegram
                  </h1>
                  <p className="login-screen-subtitle" style={{ fontSize: '0.88rem', marginBottom: 20 }}>
                    {tgAuthError || 'Не удалось подтвердить подпись Telegram WebApp.'}
                  </p>
                  <button
                    type="button"
                    className="login-btn-telegram"
                    onClick={() => {
                      if (typeof window !== 'undefined' && window.Telegram?.WebApp) {
                        const tg = window.Telegram.WebApp;
                        if (tg.initData) {
                          setTgAuthStatus('authenticating');
                          setTgAuthError(null);
                          hapticFeedback('medium');
                          authenticateWithTelegramWebApp(tg.initData)
                            .then((res) => {
                              if (res?.access_token) {
                                setTgAuthStatus('success');
                                setAuthed(true);
                                loadData(true, false, true);
                              } else {
                                setTgAuthStatus('failed');
                                setTgAuthError('Не получен токен сессии от сервера');
                              }
                            })
                            .catch((err) => {
                              setTgAuthStatus('failed');
                              setTgAuthError(err.message || 'Ошибка валидации Telegram WebApp');
                            });
                        }
                      }
                    }}
                    style={{ width: '100%', justifyContent: 'center' }}
                  >
                    Повторить попытку
                  </button>
                </>
              )}
            </motion.div>
          </div>
        </ErrorBoundary>
      );
    }

    return (
      <ErrorBoundary>
        <LoginScreen
          onLoginSuccess={handleLoginSuccess}
          onEnterDemo={handleEnterDemo}
        />
      </ErrorBoundary>
    );
  }

  return (
    <ErrorBoundary>
      <div className={`app-shell ${isBeforeLeavingActive ? 'before-leaving-mode-active' : ''}`}>
        {/* Desktop Sidebar (hidden on mobile, visible >= 768px) */}
        <aside
          className="desktop-sidebar"
          inert={isBeforeLeavingActive ? '' : undefined}
          aria-hidden={isBeforeLeavingActive ? 'true' : undefined}
        >
          {/* Desktop Sidebar Top: Profile Bubble (Tap to refresh) */}
          <div className="sidebar-top-bar" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
            <div style={{ position: 'relative' }}>
              <button
                type="button"
                className={`header-profile-bubble ${isSyncing ? 'is-syncing' : ''}`}
                onClick={() => {
                  if (isTgIos) {
                    setIsProfileMenuOpen((prev) => !prev);
                  } else {
                    handlePillRefresh();
                  }
                }}
                disabled={isSyncing}
                title={isSyncing ? 'Синхронизация с сервером...' : (isTgIos ? 'Меню профиля' : 'Нажмите для обновления')}
                aria-label={isSyncing ? 'Синхронизация данных' : (isTgIos ? 'Меню профиля' : 'Обновить данные')}
                aria-busy={isSyncing}
                aria-haspopup={isTgIos ? 'true' : undefined}
                aria-expanded={isTgIos ? isProfileMenuOpen : undefined}
              >
                <div className="header-avatar-wrapper">
                  <div className="header-avatar-circle">
                    {(userProfile?.photo_url || currentUser.photo_url) && !avatarError ? (
                      <img
                        src={userProfile?.photo_url || currentUser.photo_url}
                        alt={userProfile?.first_name || currentUser.first_name || 'User'}
                        className="header-avatar-img"
                        referrerPolicy="no-referrer"
                        onError={() => setAvatarError(true)}
                      />
                    ) : (
                      <span className="header-avatar-initial">
                        {(userProfile?.first_name || currentUser.first_name || 'П').charAt(0).toUpperCase()}
                      </span>
                    )}
                  </div>
                </div>
                <div className="header-bubble-text">
                  <span className="header-bubble-name">{userProfile?.first_name || currentUser.first_name || 'TaskerBot'}</span>
                  <span className="header-bubble-date">{todayFormatted}</span>
                </div>
              </button>

              {isTgIos && (
                <ProfileBubbleContextMenu
                  isOpen={isProfileMenuOpen}
                  onClose={() => setIsProfileMenuOpen(false)}
                  onStartBeforeLeaving={handleStartBeforeLeaving}
                  onOpenConfig={() => setIsBeforeLeavingConfigOpen(true)}
                  onRefresh={handlePillRefresh}
                  isSyncing={isSyncing}
                />
              )}
            </div>

            {!isTgIos && (
              <button
                type="button"
                className="header-before-leaving-btn desktop-icon-btn"
                onClick={handleStartBeforeLeaving}
                title="Режим «Перед выходом»"
                aria-label="Режим «Перед выходом»"
              >
                <DoorOpen size={16} />
                <span>Перед выходом</span>
              </button>
            )}

            {(userProfile?.isDemo ?? currentUser.isDemo) && (
              <button
                type="button"
                className="header-demo-chip"
                onClick={handleExitDemo}
                title="Нажмите для входа через Telegram"
              >
                <span>Демо</span>
                <span style={{ textDecoration: 'underline' }}>Войти</span>
              </button>
            )}
          </div>

          {/* Sidebar Quick Action Button */}
          <button
            className="sidebar-quick-add-btn"
            onClick={() => {
              hapticFeedback('medium');
              setQuickAddOptions({
                initialCategory: activeTab === 'groceries' ? 'grocery' : activeTab === 'goals' ? 'goal' : 'one_time',
              });
              setIsQuickAddOpen(true);
            }}
            title="Создать задачу или цель (Клавиша C или N)"
          >
            <Plus size={18} strokeWidth={2.4} />
            <span>Добавить</span>
            <kbd className="sidebar-kbd-hint">C</kbd>
          </button>

          {/* Desktop Navigation Menu */}
          <nav className="sidebar-nav">
            <div
              className="sidebar-active-pill"
              style={{
                '--tab-index': tabIndex,
                transform: `translateY(calc(${tabIndex} * 48px))`,
              }}
              aria-hidden="true"
            />
            <button
              className={`sidebar-nav-item ${activeTab === 'today' ? 'active' : ''}`}
              onClick={() => handleTabSwitch('today')}
              onMouseEnter={() => setHoveredTab('today')}
              onMouseLeave={() => setHoveredTab(null)}
              title="Сегодня"
            >
              <AnimatedCalendar
                size={18}
                active={activeTab === 'today'}
                trigger={tabSwitchTrigger}
                hovered={hoveredTab === 'today'}
              />
              <span>Сегодня</span>
              {overdueCount > 0 && <span className="dock-badge-dot" />}
            </button>

            <button
              className={`sidebar-nav-item ${activeTab === 'groceries' ? 'active' : ''}`}
              onClick={() => handleTabSwitch('groceries')}
              onMouseEnter={() => setHoveredTab('groceries')}
              onMouseLeave={() => setHoveredTab(null)}
              title="Продукты"
            >
              <AnimatedShoppingCart
                size={18}
                active={activeTab === 'groceries'}
                trigger={tabSwitchTrigger}
                hovered={hoveredTab === 'groceries'}
              />
              <span>Продукты</span>
              {unboughtGroceriesCount > 0 && (
                <span className="dock-badge-num">
                  <span className="dock-badge-val">
                    {unboughtGroceriesCount > 99 ? '99+' : unboughtGroceriesCount}
                  </span>
                </span>
              )}
            </button>

            <button
              className={`sidebar-nav-item ${activeTab === 'goals' ? 'active' : ''}`}
              onClick={() => handleTabSwitch('goals')}
              onMouseEnter={() => setHoveredTab('goals')}
              onMouseLeave={() => setHoveredTab(null)}
              title="Цели & Проекты"
            >
              <AnimatedTarget
                size={18}
                active={activeTab === 'goals'}
                trigger={tabSwitchTrigger}
                hovered={hoveredTab === 'goals'}
              />
              <span>Цели & Проекты</span>
            </button>

            <button
              className={`sidebar-nav-item ${activeTab === 'settings' ? 'active' : ''}`}
              onClick={() => handleTabSwitch('settings')}
              onMouseEnter={() => setHoveredTab('settings')}
              onMouseLeave={() => setHoveredTab(null)}
              title="Настройки"
            >
              <AnimatedSettings
                size={18}
                active={activeTab === 'settings'}
                trigger={tabSwitchTrigger}
                hovered={hoveredTab === 'settings'}
              />
              <span>Настройки</span>
            </button>
          </nav>
        </aside>

        {/* Main Application Area */}
        <div
          className="app-main-wrapper"
          inert={isBeforeLeavingActive ? '' : undefined}
          aria-hidden={isBeforeLeavingActive ? 'true' : undefined}
        >
          {/* Top Sticky Header */}
          <header className="app-header">
            <div style={{ position: 'relative' }}>
              <button
                type="button"
                className={`header-profile-bubble ${isSyncing ? 'is-syncing' : ''}`}
                onClick={() => {
                  if (isTgIos) {
                    setIsProfileMenuOpen((prev) => !prev);
                  } else {
                    handlePillRefresh();
                  }
                }}
                disabled={isSyncing}
                title={isSyncing ? 'Синхронизация с сервером...' : (isTgIos ? 'Меню профиля' : 'Нажмите для обновления')}
                aria-label={isSyncing ? 'Синхронизация данных' : (isTgIos ? 'Меню профиля' : 'Обновить данные')}
                aria-busy={isSyncing}
                aria-haspopup={isTgIos ? 'true' : undefined}
                aria-expanded={isTgIos ? isProfileMenuOpen : undefined}
              >
                <div className="header-avatar-wrapper">
                  <div className="header-avatar-circle">
                    {(userProfile?.photo_url || currentUser.photo_url) && !avatarError ? (
                      <img
                        src={userProfile?.photo_url || currentUser.photo_url}
                        alt={userProfile?.first_name || currentUser.first_name || 'User'}
                        className="header-avatar-img"
                        referrerPolicy="no-referrer"
                        onError={() => setAvatarError(true)}
                      />
                    ) : (
                      <span className="header-avatar-initial">
                        {(userProfile?.first_name || currentUser.first_name || 'П').charAt(0).toUpperCase()}
                      </span>
                    )}
                  </div>
                </div>
                <div className="header-bubble-text">
                  <span className="header-bubble-name">{userProfile?.first_name || currentUser.first_name || 'TaskerBot'}</span>
                  <span className="header-bubble-date">{todayFormatted}</span>
                </div>
              </button>

              {isTgIos && (
                <ProfileBubbleContextMenu
                  isOpen={isProfileMenuOpen}
                  onClose={() => setIsProfileMenuOpen(false)}
                  onStartBeforeLeaving={handleStartBeforeLeaving}
                  onOpenConfig={() => setIsBeforeLeavingConfigOpen(true)}
                  onRefresh={handlePillRefresh}
                  isSyncing={isSyncing}
                />
              )}
            </div>

            {!isTgIos && (
              <button
                type="button"
                className="header-before-leaving-btn"
                onClick={handleStartBeforeLeaving}
                title="Режим «Перед выходом»"
                aria-label="Режим «Перед выходом»"
              >
                <DoorOpen size={16} />
                <span>Перед выходом</span>
              </button>
            )}

            {(userProfile?.isDemo ?? currentUser.isDemo) && (
              <button
                type="button"
                className="header-demo-chip"
                onClick={handleExitDemo}
                title="Нажмите для входа через Telegram"
              >
                <span>Демо</span>
                <span style={{ textDecoration: 'underline' }}>Войти</span>
              </button>
            )}
          </header>

          {/* Main Content Area */}
          <main className="main-content-viewport">

            <div className="main-content-container">
              <AnimatePresence mode="wait" initial={false}>
                <motion.div
                  key={activeTab}
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -8 }}
                  transition={{ duration: 0.18, ease: 'easeOut' }}
                  style={{ width: '100%' }}
                >
                  {activeTab === 'today' && (
                    <TodayTab
                      dashboardData={dashboardData}
                      setDashboardData={setDashboardData}
                      goalsData={goalsData}
                      setGoalsData={setGoalsData}
                      onRefresh={() => loadData(false)}
                      onForceRefresh={() => loadData(true)}
                      isSyncing={isSyncing}
                      isInitialLoading={isInitialLoading}
                      onTaskCompleted={handleTaskCelebration}
                      warmupTimerElapsed={warmupTimerElapsed}
                      onOpenQuickAdd={(opts) => {
                        setQuickAddOptions(opts);
                        setIsQuickAddOpen(true);
                      }}
                    />
                  )}
                  {activeTab === 'groceries' && (
                    <GroceriesTab
                      groceriesData={groceriesData}
                      setGroceriesData={setGroceriesData}
                      onRefresh={loadData}
                      onForceRefresh={() => loadData(true)}
                      isSyncing={isSyncing}
                      isInitialLoading={isInitialLoading}
                      onOpenQuickAdd={(opts) => {
                        setQuickAddOptions(opts);
                        setIsQuickAddOpen(true);
                      }}
                    />
                  )}
                  {activeTab === 'goals' && (
                    <GoalsTab
                      goalsData={goalsData}
                      setGoalsData={setGoalsData}
                      dashboardData={dashboardData}
                      setDashboardData={setDashboardData}
                      onRefresh={loadData}
                      onForceRefresh={() => loadData(true)}
                      isSyncing={isSyncing}
                      isInitialLoading={isInitialLoading}
                      onOpenQuickAdd={(opts) => {
                        setQuickAddOptions(opts);
                        setIsQuickAddOpen(true);
                      }}
                    />
                  )}
                  {activeTab === 'settings' && (
                    <SettingsTab
                      onRefresh={loadData}
                      onForceRefresh={() => loadData(true)}
                      isSyncing={isSyncing}
                      isInitialLoading={isInitialLoading}
                    />
                  )}
                </motion.div>
              </AnimatePresence>
            </div>
          </main>

          {/* Floating Action Button (FAB) for Mobile Quick Add */}
          {(activeTab === 'today' || activeTab === 'groceries' || activeTab === 'goals') && (
            <motion.button
              className="app-fab mobile-only-fab"
              whileTap={{ scale: 0.9 }}
              whileHover={{ scale: 1.05 }}
              transition={{ type: 'spring', stiffness: 400, damping: 25 }}
              onClick={() => {
                hapticFeedback('medium');
                setQuickAddOptions({
                  initialCategory: activeTab === 'groceries' ? 'grocery' : activeTab === 'goals' ? 'goal' : 'one_time',
                });
                setIsQuickAddOpen(true);
              }}
              title={activeTab === 'groceries' ? "Добавить продукт" : activeTab === 'goals' ? "Создать цель" : "Создать задачу"}
              aria-label={activeTab === 'groceries' ? "Добавить продукт" : activeTab === 'goals' ? "Создать цель" : "Создать задачу"}
            >
              <Plus size={24} strokeWidth={2.4} />
            </motion.button>
          )}

          {/* Bottom Floating Navigation Dock for Mobile */}
          <nav className="bottom-dock mobile-only-dock">
            <div className="dock-card">
              <div
                className="dock-active-pill"
                style={{
                  transform: `translateX(calc(${tabIndex} * 100%))`,
                }}
                aria-hidden="true"
              />
              <motion.button
                className={`dock-nav-item ${activeTab === 'today' ? 'active' : ''}`}
                whileTap={{ scale: 0.92 }}
                onClick={() => handleTabSwitch('today')}
              >
                <AnimatedCalendar
                  size={18}
                  active={activeTab === 'today'}
                  trigger={tabSwitchTrigger}
                />
                <span>Сегодня</span>
                {overdueCount > 0 && <span className="dock-badge-dot" />}
              </motion.button>

              <motion.button
                className={`dock-nav-item ${activeTab === 'groceries' ? 'active' : ''}`}
                whileTap={{ scale: 0.92 }}
                onClick={() => handleTabSwitch('groceries')}
              >
                <AnimatedShoppingCart
                  size={18}
                  active={activeTab === 'groceries'}
                  trigger={tabSwitchTrigger}
                />
                <span>Продукты</span>
                {unboughtGroceriesCount > 0 && (
                  <span className="dock-badge-num">
                    <span className="dock-badge-val">
                      {unboughtGroceriesCount > 99 ? '99+' : unboughtGroceriesCount}
                    </span>
                  </span>
                )}
              </motion.button>

              <motion.button
                className={`dock-nav-item ${activeTab === 'goals' ? 'active' : ''}`}
                whileTap={{ scale: 0.92 }}
                onClick={() => handleTabSwitch('goals')}
              >
                <AnimatedTarget
                  size={18}
                  active={activeTab === 'goals'}
                  trigger={tabSwitchTrigger}
                />
                <span>Цели</span>
              </motion.button>

              <motion.button
                className={`dock-nav-item ${activeTab === 'settings' ? 'active' : ''}`}
                whileTap={{ scale: 0.92 }}
                onClick={() => handleTabSwitch('settings')}
              >
                <AnimatedSettings
                  size={18}
                  active={activeTab === 'settings'}
                  trigger={tabSwitchTrigger}
                />
                <span>Настройки</span>
              </motion.button>
            </div>
          </nav>
        </div>

      {/* Quick Add Bottom Sheet Modal */}
      <AnimatePresence>
        {isQuickAddOpen && (
          <QuickAddModal
            onClose={handleCloseQuickAdd}
            onTaskCreated={loadData}
            setDashboardData={setDashboardData}
            setGoalsData={setGoalsData}
            setGroceriesData={setGroceriesData}
            goalsData={goalsData}
            groceriesData={groceriesData}
            initialCategory={quickAddOptions?.initialCategory}
            initialGoalId={quickAddOptions?.initialGoalId}
            initialGoalTitle={quickAddOptions?.initialGoalTitle}
            autoStartVoice={quickAddOptions?.autoStartVoice}
            editingItem={quickAddOptions?.editingItem}
            editingType={quickAddOptions?.editingType}
          />
        )}
      </AnimatePresence>

      {/* Before Leaving Config Modal (R1) */}
      <AnimatePresence>
        {isBeforeLeavingConfigOpen && (
          <BeforeLeavingConfigModal
            isOpen={isBeforeLeavingConfigOpen}
            onClose={() => setIsBeforeLeavingConfigOpen(false)}
            onStartSession={handleStartBeforeLeaving}
          />
        )}
      </AnimatePresence>

      {/* Before Leaving Active Session Overlay (Milestone 3 / R2) */}
      <AnimatePresence>
        {isBeforeLeavingActive && activeBeforeLeavingSession && (
          <BeforeLeavingActiveOverlay
            session={activeBeforeLeavingSession}
            onToggleItem={handleToggleBeforeLeavingItem}
            onFinishSession={handleFinishBeforeLeavingSession}
            isFinishing={isFinishingBeforeLeaving}
          />
        )}
      </AnimatePresence>

      {/* Before Leaving Active Session State (M2 / M3) */}
      {isBeforeLeavingActive && (
        <div style={{ display: 'none' }} data-before-leaving-active={isBeforeLeavingActive} />
      )}

      {/* iOS Safari PWA Smart Banner & Install Flow */}
      <IosPwaPrompt />
      </div>
    </ErrorBoundary>
  );
}
