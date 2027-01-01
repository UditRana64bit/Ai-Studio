import { useState, type FormEvent } from 'react';
import { Eye, EyeOff, Lock, ArrowRight } from 'lucide-react';
import { apiRequest, ApiError, setMemorySessionToken } from '../lib/api';
import type { SessionInfo } from '../types/studio';

interface LoginViewProps {
  session: SessionInfo;
  sessionError?: string;
  onRetrySession?: () => void;
  onAuthenticated: (username: string) => void;
}

export function LoginView({
  session,
  sessionError,
  onRetrySession,
  onAuthenticated,
}: LoginViewProps) {
  const isBootstrapMode = !session.configured && session.canBootstrap;
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');

    if (isBootstrapMode) {
      if (username.trim().length < 2) {
        setError('Choose a username of at least 2 characters.');
        return;
      }
      if (password.length < 8) {
        setError('Choose a password of at least 8 characters.');
        return;
      }
      if (password !== confirmPassword) {
        setError('Passwords do not match.');
        return;
      }
    } else if (!username.trim() || !password) {
      setError('Enter both your username and password.');
      return;
    }

    setSubmitting(true);
    try {
      const endpoint = isBootstrapMode ? '/api/auth/bootstrap' : '/api/auth/login';
      const result = await apiRequest<{
        authenticated: boolean;
        username: string;
        sessionToken?: string;
      }>(endpoint, {
        method: 'POST',
        body: JSON.stringify({ username: username.trim(), password }),
      });
      if (result.authenticated) {
        if (result.sessionToken) {
          setMemorySessionToken(result.sessionToken);
        }
        onAuthenticated(result.username);
      }
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : 'Unable to sign in right now. Please try again.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F7F8FA] flex flex-col lg:grid lg:grid-cols-12">
      {/* Calm editorial left panel */}
      <div className="hidden lg:flex lg:col-span-6 xl:col-span-7 flex-col justify-between p-12 xl:p-16 bg-[#142926] text-[#F3F6F5]">
        <div>
          <p className="font-display text-lg font-semibold tracking-tight text-white">
            Private Site Studio
          </p>
        </div>

        <div className="max-w-lg space-y-6">
          <h1 className="font-display text-4xl xl:text-[42px] font-semibold leading-[1.15] tracking-tight text-white">
            A quiet workspace for updating your live site.
          </h1>
          <p className="text-[15px] leading-relaxed text-[#B9CAC7]">
            Craft daily notes, refresh color palettes, edit repository files through chat, preview live deployments, and revert safely to any previous commit—all behind one private lock.
          </p>

          <div className="pt-4 border-t border-white/15 grid grid-cols-3 gap-6 text-xs text-[#C6D5D2]">
            <div>
              <p className="font-medium text-white">Adaptive Form</p>
              <p className="mt-1 leading-relaxed text-[#A8BCB8]">
                Syncs fields directly from your repository schema.
              </p>
            </div>
            <div>
              <p className="font-medium text-white">Atomic Commits</p>
              <p className="mt-1 leading-relaxed text-[#A8BCB8]">
                One clean commit triggers a single Vercel rebuild.
              </p>
            </div>
            <div>
              <p className="font-medium text-white">Safe Reverts</p>
              <p className="mt-1 leading-relaxed text-[#A8BCB8]">
                Restore any prior commit without losing history.
              </p>
            </div>
          </div>
        </div>

        <p className="text-xs text-[#8FA8A3]">
          All credentials and repository tokens stay strictly on the server.
        </p>
      </div>

      {/* Right auth column */}
      <div className="flex-1 lg:col-span-6 xl:col-span-5 flex items-center justify-center p-6 sm:p-10 lg:p-12">
        <div className="w-full max-w-md">
          <div className="lg:hidden mb-8">
            <p className="font-display text-lg font-semibold tracking-tight text-[#111827]">
              Private Site Studio
            </p>
          </div>

          <div className="bg-white border border-[#E3E6EC] rounded-xl p-8">
            <div className="mb-6">
              <div className="inline-flex items-center justify-center w-10 h-10 rounded-lg bg-[#EAF2F1] text-[#1B4D47] mb-4">
                <Lock className="w-4 h-4" aria-hidden="true" />
              </div>
              <h2 className="font-display text-2xl font-semibold tracking-tight text-[#111827]">
                {isBootstrapMode ? 'Create Studio Access' : 'Sign in'}
              </h2>
              <p className="mt-1.5 text-sm text-[#526071] leading-relaxed">
                {isBootstrapMode
                  ? 'No admin environment credentials are set yet. Claim a temporary password for this preview session. Before deploying, set ADMIN_USERNAME and ADMIN_PASSWORD in your environment variables.'
                  : 'Enter your private studio credentials to unlock the workspace.'}
              </p>
            </div>

            {sessionError && (
              <div
                role="alert"
                className="mb-5 rounded-lg border border-[#B91C1C]/25 bg-[#FEF2F2] px-4 py-3 text-xs text-[#991B1B] leading-relaxed space-y-2"
              >
                <p>{sessionError}</p>
                {onRetrySession && (
                  <button
                    type="button"
                    onClick={onRetrySession}
                    className="font-medium underline hover:text-[#7F1D1D]"
                  >
                    Retry connection
                  </button>
                )}
              </div>
            )}

            {!sessionError && !session.configured && !session.canBootstrap && (
              <div className="mb-5 rounded-lg border border-[#B45309]/25 bg-[#FFFBEB] px-4 py-3 text-xs text-[#92400E] leading-relaxed">
                Server credentials are not configured. Set <code className="font-mono">ADMIN_USERNAME</code> and{' '}
                <code className="font-mono">ADMIN_PASSWORD</code> in your environment secrets to unlock access.
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-4" noValidate>
              <div>
                <label
                  htmlFor="login-username"
                  className="block text-xs font-medium text-[#334155] mb-1.5"
                >
                  Username
                </label>
                <input
                  id="login-username"
                  type="text"
                  autoComplete="username"
                  autoFocus
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="Enter username"
                  className="w-full h-11 px-3.5 rounded-lg border border-[#D4DAE3] bg-white text-sm text-[#111827] placeholder:text-[#8A97A8] focus:border-[#1B4D47] focus:outline-none focus:ring-2 focus:ring-[#1B4D47]/15 transition-colors"
                />
              </div>

              <div>
                <label
                  htmlFor="login-password"
                  className="block text-xs font-medium text-[#334155] mb-1.5"
                >
                  Password
                </label>
                <div className="relative">
                  <input
                    id="login-password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete={isBootstrapMode ? 'new-password' : 'current-password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={isBootstrapMode ? 'At least 8 characters' : 'Enter password'}
                    className="w-full h-11 pl-3.5 pr-11 rounded-lg border border-[#D4DAE3] bg-white text-sm text-[#111827] placeholder:text-[#8A97A8] focus:border-[#1B4D47] focus:outline-none focus:ring-2 focus:ring-[#1B4D47]/15 transition-colors"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-0 top-0 h-11 w-11 inline-flex items-center justify-center text-[#667589] hover:text-[#111827] transition-colors"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              {isBootstrapMode && (
                <div>
                  <label
                    htmlFor="login-confirm"
                    className="block text-xs font-medium text-[#334155] mb-1.5"
                  >
                    Confirm password
                  </label>
                  <input
                    id="login-confirm"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="new-password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Repeat password"
                    className="w-full h-11 px-3.5 rounded-lg border border-[#D4DAE3] bg-white text-sm text-[#111827] placeholder:text-[#8A97A8] focus:border-[#1B4D47] focus:outline-none focus:ring-2 focus:ring-[#1B4D47]/15 transition-colors"
                  />
                </div>
              )}

              {error && (
                <div
                  role="alert"
                  className="rounded-lg border border-[#B91C1C]/25 bg-[#FEF2F2] px-3.5 py-2.5 text-xs text-[#991B1B]"
                >
                  {error}
                </div>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="w-full h-11 inline-flex items-center justify-center gap-2 rounded-lg bg-[#1B4D47] hover:bg-[#143A35] disabled:opacity-60 text-white text-sm font-medium transition-colors"
              >
                <span>
                  {submitting
                    ? isBootstrapMode
                      ? 'Saving access...'
                      : 'Signing in...'
                    : isBootstrapMode
                    ? 'Set password & enter studio'
                    : 'Unlock studio'}
                </span>
                {!submitting && <ArrowRight className="w-4 h-4" aria-hidden="true" />}
              </button>
            </form>
          </div>
        </div>
      </div>
    </div>
  );
}
