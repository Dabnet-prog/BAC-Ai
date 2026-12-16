import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut, type User } from 'firebase/auth';
import {
  BarChart3,
  BookOpen,
  Dumbbell,
  FilePlus2,
  FolderOpen,
  Home,
  LogOut,
  Moon,
  Settings,
  Sun,
} from 'lucide-react';
import { auth, googleProvider } from './shared/firestore/client';
import {
  loadFullWorkspace,
  loadOfflineWorkspaceCache,
  updateUserSettings,
  type WorkspaceSnapshot,
} from './shared/firestore/repository';
import {
  ErrorBoundary,
  SkeletonList,
  SourceDrawer,
  ToastContainer,
  type SourceDrawerTarget,
  type ToastItem,
} from './shared/ui/FeedbackUi';
import { RealResultGateModal } from './shared/ui/RealResultGateModal';

const DashboardPage = lazy(() => import('./pages/DashboardPage'));
const LessonsPage = lazy(() => import('./pages/LessonsPage'));
const LessonDetailPage = lazy(() => import('./pages/LessonDetailPage'));
const LibraryPage = lazy(() => import('./pages/LibraryPage'));
const TrainingPage = lazy(() => import('./pages/TrainingPage'));
const ProgressPage = lazy(() => import('./pages/ProgressPage'));
const SettingsPage = lazy(() => import('./pages/SettingsPage'));

type MainNavKey = 'dashboard' | 'lessons' | 'training' | 'progress' | 'library' | 'settings';

const NAV_ITEMS: Array<{ key: Exclude<MainNavKey, 'settings'>; label: string; icon: typeof Home }> = [
  { key: 'dashboard', label: 'الرئيسية', icon: Home },
  { key: 'lessons', label: 'الدروس', icon: BookOpen },
  { key: 'training', label: 'التدريب', icon: Dumbbell },
  { key: 'progress', label: 'التقدم', icon: BarChart3 },
  { key: 'library', label: 'المكتبة', icon: FolderOpen },
];

export default function App() {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [workspace, setWorkspace] = useState<WorkspaceSnapshot | null>(null);
  const [loadingWorkspace, setLoadingWorkspace] = useState(false);
  const [authError, setAuthError] = useState('');

  const [nav, setNav] = useState<MainNavKey>('dashboard');
  const [selectedLessonId, setSelectedLessonId] = useState<string | null>(null);
  const [trainingInitLessonId, setTrainingInitLessonId] = useState<string | undefined>(undefined);
  const [trainingInitTab, setTrainingInitTab] = useState<'practice' | 'blind' | 'errors'>('practice');
  const [libraryInitTab, setLibraryInitTab] = useState<'library' | 'review' | 'links'>('library');
  const [uploadTrigger, setUploadTrigger] = useState(0);

  const [sourceDrawer, setSourceDrawer] = useState<SourceDrawerTarget | null>(null);
  const [realResultGateOpen, setRealResultGateOpen] = useState(false);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [themeSetting, setThemeSetting] = useState<'light' | 'dark' | 'system'>('system');

  const pushToast = useCallback(
    (message: string, tone: 'info' | 'success' | 'error' = 'info', undoAction?: () => void) => {
      const id = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      setToasts((prev) => [...prev.slice(-3), { id, message, tone, undoAction }]);
      window.setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, 5000);
    },
    [],
  );

  // Sync theme class on <html>
  useEffect(() => {
    const root = document.documentElement;
    const applyTheme = () => {
      const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
      const shouldBeDark = themeSetting === 'dark' || (themeSetting === 'system' && prefersDark);
      root.classList.toggle('dark', shouldBeDark);
    };
    applyTheme();
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    mq.addEventListener('change', applyTheme);
    return () => mq.removeEventListener('change', applyTheme);
  }, [themeSetting]);

  const refreshWorkspace = useCallback(async () => {
    if (!auth.currentUser) return;
    setLoadingWorkspace(true);
    try {
      const snap = await loadFullWorkspace();
      setWorkspace(snap);
      setThemeSetting(snap.settings.theme);
    } catch (err) {
      const cached = loadOfflineWorkspaceCache(auth.currentUser.uid);
      if (cached) {
        setWorkspace(cached);
        pushToast('تم تحميل نسخة العمل المخزنة محلياً لعدم توفر اتصال.', 'info');
      } else {
        pushToast(err instanceof Error ? err.message : 'تعذر تحميل بيانات الحساب.', 'error');
      }
    } finally {
      setLoadingWorkspace(false);
    }
  }, [pushToast]);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (firebaseUser) => {
      setUser(firebaseUser);
      setAuthReady(true);
      if (firebaseUser) {
        refreshWorkspace();
      } else {
        setWorkspace(null);
      }
    });
    return unsub;
  }, [refreshWorkspace]);

  async function handleSignIn() {
    setAuthError('');
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      setAuthError(
        err instanceof Error ? err.message : 'تعذر إتمام تسجيل الدخول بحساب Google.',
      );
    }
  }

  async function handleToggleThemeQuick() {
    const isDarkNow = document.documentElement.classList.contains('dark');
    const next: 'light' | 'dark' = isDarkNow ? 'light' : 'dark';
    setThemeSetting(next);
    if (workspace) {
      await updateUserSettings({ theme: next });
      await refreshWorkspace();
    }
  }

  function openLesson(lessonId: string) {
    setSelectedLessonId(lessonId);
    setNav('lessons');
  }

  function openTraining(lessonId: string, mode: 'تدريب' | 'أعمى') {
    setTrainingInitLessonId(lessonId);
    setTrainingInitTab(mode === 'أعمى' ? 'blind' : 'practice');
    setNav('training');
  }

  function handlePromptRealResultGate() {
    if (!workspace) return;
    if (workspace.settings.ignoredRealResultPrompts >= 3) {
      return;
    }
    setRealResultGateOpen(true);
  }

  const activeLesson =
    selectedLessonId && workspace
      ? workspace.lessons.find((l) => l.id === selectedLessonId && l.deletedAt === 0) || null
      : null;

  return (
    <ErrorBoundary>
      {!authReady ? (
        <div className="min-h-screen flex items-center justify-center p-6">
          <div className="max-w-md w-full">
            <SkeletonList rows={3} />
          </div>
        </div>
      ) : !user ? (
        <div className="min-h-screen flex items-center justify-center p-6 bg-slate-50 dark:bg-slate-950">
          <div className="max-w-lg w-full rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 space-y-6 text-center">
            <div className="space-y-2">
              <h1 className="text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
                AI BAC
              </h1>
              <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                منظومتك الشخصية للبكالوريا المغربية: تحليل الوطنيات والفروض والتمارين والتصحيحات
                بالهرم المعكوس قبل دراسة الدرس، ثم التدريب والاختبار الأعمى حتى الإتقان.
              </p>
            </div>

            {authError && (
              <div className="rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 p-3 text-xs text-red-800 dark:text-red-200">
                {authError}
              </div>
            )}

            <button
              type="button"
              onClick={handleSignIn}
              className="w-full rounded-xl bg-teal-700 hover:bg-teal-600 text-white px-6 py-3.5 text-sm font-semibold min-h-[44px] transition-colors cursor-pointer"
            >
              تسجيل الدخول بحساب Google للمتابعة
            </button>

            <p className="text-xs text-slate-500">
              بياناتك ودروسك ومحاولاتك محفوظة بشكل خاص لحسابك وحده مع إمكانية التصدير والنقل في أي وقت.
            </p>
          </div>
        </div>
      ) : (
        <div className="min-h-screen flex flex-col md:flex-row bg-slate-50 dark:bg-slate-950">
          {/* Desktop Sidebar (5 destinations) */}
          <aside className="hidden md:flex md:w-64 md:flex-col md:shrink-0 border-l border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 justify-between">
            <div className="space-y-6">
              <div className="px-3 pt-2">
                <span className="text-xl font-bold tracking-tight text-slate-900 dark:text-white whitespace-nowrap">
                  AI BAC
                </span>
              </div>

              <nav className="space-y-1" aria-label="التنقل الرئيسي">
                {NAV_ITEMS.map((item) => {
                  const Icon = item.icon;
                  const active = nav === item.key;
                  return (
                    <button
                      key={item.key}
                      type="button"
                      onClick={() => {
                        if (item.key !== 'lessons') setSelectedLessonId(null);
                        setNav(item.key);
                      }}
                      className={`w-full flex items-center gap-3 rounded-xl px-3.5 py-2.5 text-sm font-semibold min-h-[44px] transition-colors whitespace-nowrap cursor-pointer ${
                        active
                          ? 'bg-teal-50 dark:bg-teal-950/50 text-teal-800 dark:text-teal-300'
                          : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/60'
                      }`}
                    >
                      <Icon className="w-4 h-4 shrink-0" />
                      <span>{item.label}</span>
                    </button>
                  );
                })}
              </nav>
            </div>

            <div className="space-y-2 pt-4 border-t border-slate-200 dark:border-slate-800">
              <div className="px-3 text-xs text-slate-500 truncate">{user.email}</div>
              <button
                type="button"
                onClick={() => signOut(auth)}
                className="w-full flex items-center gap-2 rounded-xl px-3 py-2 text-xs font-medium text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 min-h-[40px] cursor-pointer"
              >
                <LogOut className="w-4 h-4 shrink-0" />
                <span>تسجيل الخروج</span>
              </button>
            </div>
          </aside>

          {/* Main Area */}
          <div className="flex-1 flex flex-col min-w-0">
            {/* Top Bar (3 clean zones) */}
            <header className="sticky top-0 z-30 flex items-center justify-between gap-4 px-4 sm:px-6 py-3 bg-white/95 dark:bg-slate-900/95 backdrop-blur border-b border-slate-200 dark:border-slate-800">
              <span className="md:hidden text-lg font-bold tracking-tight text-slate-900 dark:text-white whitespace-nowrap shrink-0">
                AI BAC
              </span>
              <span className="hidden md:inline text-sm font-medium text-slate-500 truncate">
                منهجية الفهم الموجه بالغاية
              </span>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={handleToggleThemeQuick}
                  aria-label="تبديل المظهر الفاتح والداكن"
                  className="p-2.5 rounded-xl border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800 min-h-[40px] min-w-[40px] flex items-center justify-center cursor-pointer"
                >
                  <Sun className="w-4 h-4 hidden dark:block" />
                  <Moon className="w-4 h-4 block dark:hidden" />
                </button>
                <button
                  type="button"
                  onClick={() => setNav('settings')}
                  aria-label="الإعدادات"
                  className={`p-2.5 rounded-xl border min-h-[40px] min-w-[40px] flex items-center justify-center cursor-pointer ${
                    nav === 'settings'
                      ? 'border-teal-600 bg-teal-50 dark:bg-teal-950/40 text-teal-700 dark:text-teal-300'
                      : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800'
                  }`}
                >
                  <Settings className="w-4 h-4" />
                </button>
              </div>
            </header>

            <main className="flex-1 p-4 sm:p-6 pb-24 md:pb-8 max-w-6xl w-full mx-auto">
              {!workspace || loadingWorkspace ? (
                <SkeletonList rows={4} />
              ) : (
                <Suspense fallback={<SkeletonList rows={4} />}>
                  {nav === 'dashboard' && (
                    <DashboardPage
                      workspace={workspace}
                      onOpenLesson={openLesson}
                      onGoToLibrary={() => {
                        setLibraryInitTab('review');
                        setNav('library');
                      }}
                      onGoToTrainingReview={() => {
                        setTrainingInitTab('errors');
                        setNav('training');
                      }}
                      onOpenRealResultGate={() => setRealResultGateOpen(true)}
                    />
                  )}

                  {nav === 'lessons' && activeLesson && (
                    <LessonDetailPage
                      lesson={activeLesson}
                      workspace={workspace}
                      onBack={() => setSelectedLessonId(null)}
                      onStartTraining={openTraining}
                      onOpenSource={setSourceDrawer}
                      onPromptRealResultGate={handlePromptRealResultGate}
                      onRefresh={refreshWorkspace}
                      onToast={pushToast}
                    />
                  )}

                  {nav === 'lessons' && !activeLesson && (
                    <LessonsPage
                      workspace={workspace}
                      onOpenLesson={(lid) => setSelectedLessonId(lid)}
                      onRefresh={refreshWorkspace}
                      onToast={pushToast}
                    />
                  )}

                  {nav === 'library' && (
                    <LibraryPage
                      uid={user.uid}
                      workspace={workspace}
                      initialTab={libraryInitTab}
                      openUploadTrigger={uploadTrigger}
                      onRefresh={refreshWorkspace}
                      onToast={pushToast}
                    />
                  )}

                  {nav === 'training' && (
                    <TrainingPage
                      workspace={workspace}
                      initialLessonId={trainingInitLessonId}
                      initialTab={trainingInitTab}
                      onOpenLesson={openLesson}
                      onRefresh={refreshWorkspace}
                      onToast={pushToast}
                    />
                  )}

                  {nav === 'progress' && (
                    <ProgressPage
                      workspace={workspace}
                      onOpenLesson={openLesson}
                      onOpenRealResultGate={() => setRealResultGateOpen(true)}
                      onRefresh={refreshWorkspace}
                      onToast={pushToast}
                    />
                  )}

                  {nav === 'settings' && (
                    <SettingsPage
                      workspace={workspace}
                      onRefresh={refreshWorkspace}
                      onThemeChange={setThemeSetting}
                      onToast={pushToast}
                    />
                  )}
                </Suspense>
              )}
            </main>
          </div>

          {/* Floating Add Files Action Button */}
          <button
            type="button"
            onClick={() => {
              setLibraryInitTab('library');
              setUploadTrigger((n) => n + 1);
              setNav('library');
            }}
            className="fixed bottom-20 md:bottom-6 left-4 z-40 inline-flex items-center gap-2 rounded-xl bg-teal-700 hover:bg-teal-600 text-white px-4 py-3 text-xs font-semibold shadow-md min-h-[44px] cursor-pointer"
          >
            <FilePlus2 className="w-4 h-4 shrink-0" />
            <span>إضافة ملفات</span>
          </button>

          {/* Mobile Bottom Navigation (5 destinations only) */}
          <nav
            className="md:hidden fixed bottom-0 inset-x-0 z-30 grid grid-cols-5 bg-white/95 dark:bg-slate-900/95 backdrop-blur border-t border-slate-200 dark:border-slate-800 h-16"
            aria-label="التنقل السفلي"
          >
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = nav === item.key;
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => {
                    if (item.key !== 'lessons') setSelectedLessonId(null);
                    setNav(item.key);
                  }}
                  className={`flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium cursor-pointer ${
                    active
                      ? 'text-teal-700 dark:text-teal-400 font-bold'
                      : 'text-slate-500 dark:text-slate-400'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span className="truncate">{item.label}</span>
                </button>
              );
            })}
          </nav>

          {/* Global Modals & Drawers */}
          {workspace && (
            <>
              <SourceDrawer
                target={sourceDrawer}
                files={workspace.files}
                onClose={() => setSourceDrawer(null)}
              />
              <RealResultGateModal
                open={realResultGateOpen}
                lessons={workspace.lessons}
                settings={workspace.settings}
                onSaved={async () => {
                  setRealResultGateOpen(false);
                  await refreshWorkspace();
                  pushToast('تم حفظ النتيجة الحقيقية ومعايرة البيانات.', 'success');
                }}
                onDismiss={async (ignored) => {
                  setRealResultGateOpen(false);
                  if (ignored) {
                    await updateUserSettings({
                      ignoredRealResultPrompts:
                        (workspace.settings.ignoredRealResultPrompts || 0) + 1,
                    });
                    await refreshWorkspace();
                  }
                }}
              />
            </>
          )}

          <ToastContainer
            toasts={toasts}
            onDismiss={(id) => setToasts((prev) => prev.filter((t) => t.id !== id))}
          />
        </div>
      )}
    </ErrorBoundary>
  );
}
