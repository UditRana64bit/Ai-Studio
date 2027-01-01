export interface ServerEnv {
  adminUsername: string;
  adminPassword: string;
  sessionSecret: string;
  hasExplicitSessionSecret: boolean;
  geminiApiKey: string;
  githubToken: string;
  githubOwner: string;
  githubRepo: string;
  githubBranch: string;
  liveSiteUrl: string;
  vercelToken: string;
  vercelProjectId: string;
  vercelTeamId: string;
  isProduction: boolean;
}

export function sanitizeHttpUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString().replace(/\/$/, '');
    }
    return '';
  } catch {
    return '';
  }
}

export function getEnv(): ServerEnv {
  return {
    adminUsername: (process.env.ADMIN_USERNAME ?? '').trim(),
    adminPassword: process.env.ADMIN_PASSWORD ?? '',
    sessionSecret: (process.env.SESSION_SECRET ?? '').trim(),
    hasExplicitSessionSecret: Boolean((process.env.SESSION_SECRET ?? '').trim()),
    geminiApiKey: (process.env.GEMINI_API_KEY ?? '').trim(),
    githubToken: (process.env.GITHUB_TOKEN ?? '').trim(),
    githubOwner: (process.env.GITHUB_OWNER ?? '').trim(),
    githubRepo: (process.env.GITHUB_REPO ?? '').trim(),
    githubBranch: (process.env.GITHUB_BRANCH ?? 'main').trim() || 'main',
    liveSiteUrl: sanitizeHttpUrl(process.env.LIVE_SITE_URL ?? ''),
    vercelToken: (process.env.VERCEL_TOKEN ?? '').trim(),
    vercelProjectId: (process.env.VERCEL_PROJECT_ID ?? '').trim(),
    vercelTeamId: (process.env.VERCEL_TEAM_ID ?? '').trim(),
    isProduction: process.env.NODE_ENV === 'production',
  };
}

export function isAuthEnvConfigured(): boolean {
  const env = getEnv();
  return Boolean(env.adminUsername && env.adminPassword);
}

export function isGitHubConfigured(): boolean {
  const env = getEnv();
  return Boolean(env.githubToken && env.githubOwner && env.githubRepo);
}

export function isGeminiConfigured(): boolean {
  return Boolean(getEnv().geminiApiKey);
}

export function isVercelConfigured(): boolean {
  const env = getEnv();
  return Boolean(env.vercelToken && env.vercelProjectId);
}
