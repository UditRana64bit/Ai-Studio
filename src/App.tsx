import { useCallback, useEffect, useState } from 'react';
import { LogOut, Loader2 } from 'lucide-react';
import { apiRequest, setMemorySessionToken, setUnauthorizedHandler } from './lib/api';
import { ToastProvider, useToast } from './components/Toast';
import { LoginView } from './components/LoginView';
import { DailyFormView } from './components/DailyFormView';
import { AiStudioView } from './components/AiStudioView';
import { PreviewHistoryView } from './components/PreviewHistoryView';
import type {
  ChatMessage,
  FileChange,
  SessionInfo,
  StudioConfig,
  StudioSchema,
} from './types/studio';

type WorkspaceTab = 'form' | 'studio' | 'history';

const DEFAULT_CONFIG: StudioConfig = {
  githubConfigured: false,
  geminiConfigured: false,
  vercelConfigured: false,
  owner: '',
  repo: '',
  branch: 'main',
  liveSiteUrl: '',
  imageMode: 'svg',
};

function StudioShell() {
  const { notify } = useToast();
  const [session, setSession] = useState<SessionInfo | null>(null);
  const [sessionError, setSessionError] = useState<string>('');
  const [config, setConfig] = useState<StudioConfig>(DEFAULT_CONFIG);
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('form');
  const [syncedSchema, setSyncedSchema] = useState<StudioSchema | null>(null);
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [stagedDraft, setStagedDraft] = useState<FileChange[]>([]);
  const [historyRefreshSignal, setHistoryRefreshSignal] = useState(0);

  const loadSession = useCallback(async () => {
    setSessionError('');
    try {
      const info = await apiRequest<SessionInfo>('/api/auth/session');
      setSession(info);
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Unable to reach the server API.';
      setSessionError(msg);
      setSession({ authenticated: false, configured: true, canBootstrap: false });
    }
  }, []);

  const loadConfig = useCallback(async () => {
    try {
      const cfg = await apiRequest<StudioConfig>('/api/studio/config');
      setConfig(cfg);
    } catch {
      // Handled via global 401 handler or inline empty states
    }
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(() => {
      setSession((prev) => ({
        authenticated: false,
        configured: prev?.configured ?? true,
        canBootstrap: false,
      }));
    });
    void loadSession();
  }, [loadSession]);

  useEffect(() => {
    if (session?.authenticated) {
      void loadConfig();
    }
  }, [session?.authenticated, loadConfig]);

  const handleAuthenticated = (username: string) => {
    setSessionError('');
    setSession({
      authenticated: true,
      username,
      configured: true,
      canBootstrap: false,
    });
  };

  const handleLogout = async () => {
    try {
      await apiRequest('/api/auth/logout', { method: 'POST' });
    } catch {
      // Clear local session regardless
    }
    setMemorySessionToken(null);
    setSession((prev) => ({
      authenticated: false,
      configured: prev?.configured ?? true,
      canBootstrap: prev?.canBootstrap ?? false,
    }));
    setChatMessages([]);
    setStagedDraft([]);
    setActiveTab('form');
    notify('info', 'Signed out', 'Your session cookie has been cleared.');
  };

  const handlePublished = (_commitSha: string) => {
    setHistoryRefreshSignal((n) => n + 1);
  };

  if (session === null) {
    return (
      <div className="min-h-screen bg-[#F7F8FA] flex items-center justify-center">
        <div className="inline-flex items-center gap-2.5 text-sm text-[#526071]">
          <Loader2 className="w-4 h-4 animate-spin text-[#1B4D47]" />
          Checking studio access...
        </div>
      </div>
    );
  }

  if (!session.authenticated) {
    return (
      <LoginView
        session={session}
        sessionError={sessionError}
        onRetrySession={loadSession}
        onAuthenticated={handleAuthenticated}
      />
    );
  }

  const missingEnvItems: string[] = [];
  if (!config.geminiConfigured) missingEnvItems.push('GEMINI_API_KEY');
  if (!config.githubConfigured) {
    missingEnvItems.push('GITHUB_TOKEN', 'GITHUB_OWNER', 'GITHUB_REPO');
  }

  return (
    <div className="min-h-screen bg-[#F7F8FA] flex flex-col">
      {/* Strict 3-zone top bar */}
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur-sm border-b border-[#E3E6EC]">
        <div className="max-w-[1360px] mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-4 sm:gap-8">
          {/* Zone 1: Single-line wordmark */}
          <a
            href="#studio"
            onClick={(e) => {
              e.preventDefault();
              setActiveTab('form');
            }}
            className="font-display text-base sm:text-lg font-semibold tracking-tight text-[#111827] whitespace-nowrap shrink-0"
          >
            Private Site Studio
          </a>

          {/* Zone 2: Clean single-line navigation links */}
          <nav aria-label="Studio workspaces" className="hidden sm:flex items-center gap-6 lg:gap-8">
            {[
              { id: 'form' as const, label: 'Daily Form' },
              {
                id: 'studio' as const,
                label: stagedDraft.length > 0 ? `AI Studio (${stagedDraft.length})` : 'AI Studio',
              },
              { id: 'history' as const, label: 'Preview & History' },
            ].map((item) => {
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`relative h-16 inline-flex items-center text-sm font-medium whitespace-nowrap shrink-0 transition-colors ${
                    active ? 'text-[#111827]' : 'text-[#526071] hover:text-[#111827]'
                  }`}
                >
                  {item.label}
                  {active && (
                    <span
                      aria-hidden="true"
                      className="absolute bottom-0 left-0 right-0 h-[2px] bg-[#1B4D47]"
                    />
                  )}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: Primary action */}
          <button
            type="button"
            onClick={() => void handleLogout()}
            className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg border border-[#D4DAE3] bg-white hover:bg-[#F7F8FA] text-xs font-medium text-[#111827] whitespace-nowrap shrink-0 transition-colors"
          >
            <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
            Sign Out
          </button>
        </div>

        {/* Compact mobile tab strip */}
        <div className="sm:hidden flex items-center border-t border-[#F1F3F6] px-2 overflow-x-auto">
          {[
            { id: 'form' as const, label: 'Daily Form' },
            {
              id: 'studio' as const,
              label: stagedDraft.length > 0 ? `AI Studio (${stagedDraft.length})` : 'AI Studio',
            },
            { id: 'history' as const, label: 'Preview & History' },
          ].map((item) => {
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`flex-1 py-2.5 px-3 text-xs font-medium whitespace-nowrap border-b-2 transition-colors ${
                  active
                    ? 'border-[#1B4D47] text-[#111827]'
                    : 'border-transparent text-[#526071]'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </div>
      </header>

      {/* Main content container */}
      <main className="flex-1 w-full max-w-[1360px] mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6">
        {missingEnvItems.length > 0 && (
          <div className="rounded-xl border border-[#B45309]/25 bg-[#FFFBEB] px-5 py-3.5 text-xs text-[#92400E] leading-relaxed">
            <span className="font-medium">Environment setup incomplete:</span> Configure{' '}
            <code className="font-mono">{missingEnvItems.join(', ')}</code> in your server environment secrets (or Vercel project settings) to enable live GitHub publishing and AI generation.
          </div>
        )}

        {activeTab === 'form' && (
          <DailyFormView
            config={config}
            syncedSchema={syncedSchema}
            onSchemaUpdated={setSyncedSchema}
            onPublished={handlePublished}
          />
        )}

        {activeTab === 'studio' && (
          <AiStudioView
            config={config}
            messages={chatMessages}
            setMessages={setChatMessages}
            stagedDraft={stagedDraft}
            setStagedDraft={setStagedDraft}
            onSchemaUpdated={setSyncedSchema}
            onPublished={handlePublished}
          />
        )}

        {activeTab === 'history' && (
          <PreviewHistoryView
            config={config}
            refreshSignal={historyRefreshSignal}
            onReverted={handlePublished}
          />
        )}
      </main>
    </div>
  );
}

export default function App() {
  return (
    <ToastProvider>
      <StudioShell />
    </ToastProvider>
  );
}
