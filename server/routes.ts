import { Router, type Request, type Response } from 'express';
import {
  bootstrapAdmin,
  canBootstrapAdmin,
  checkLoginRateLimit,
  clearLoginFailures,
  clearSessionCookie,
  getSessionUser,
  isAuthReady,
  issueSessionCookie,
  recordLoginFailure,
  requireAuth,
  verifyCredentials,
  type AuthedRequest,
} from './auth.js';
import {
  getEnv,
  isGeminiConfigured,
  isGitHubConfigured,
  isVercelConfigured,
} from './env.js';
import {
  atomicCommit,
  getCommits,
  getFileContent,
  getMultipleFiles,
  getRepoTree,
  revertToCommit,
  validateBranchName,
  validateRepoPath,
} from './github.js';
import { getLatestDeployment } from './vercel.js';
import {
  generateDailyFormUpdate,
  getDefaultSchemaForMode,
  runStudioChat,
  suggestCustomFields,
  syncSchemaFromRepo,
} from './gemini.js';
import type {
  FileChange,
  OccasionMode,
  SessionInfo,
  StudioConfig,
  StudioSchema,
} from '../src/types/studio';

const VALID_MODES = new Set<OccasionMode>([
  'Daily Flirt',
  'Birthday',
  'Apology',
  'Anniversary',
  'New Year',
  'Custom Event',
]);

function getClientIp(req: Request): string {
  const fwd = String(req.headers['x-forwarded-for'] ?? '').split(',')[0].trim();
  return fwd || req.socket.remoteAddress || 'unknown';
}

function sendError(res: Response, status: number, err: unknown, fallback: string): void {
  const message = err instanceof Error ? err.message : fallback;
  res.status(status).json({ error: message || fallback });
}

export function createApiRouter(): Router {
  const router = Router();

  // ---- Authentication routes ----

  router.get('/auth/session', (req: Request, res: Response) => {
    const user = getSessionUser(req);
    const payload: SessionInfo = {
      authenticated: Boolean(user),
      username: user ?? undefined,
      configured: isAuthReady(),
      canBootstrap: canBootstrapAdmin(),
    };
    res.json(payload);
  });

  router.post('/auth/bootstrap', (req: Request, res: Response) => {
    if (!canBootstrapAdmin()) {
      res.status(403).json({
        error: 'Initial admin setup is already locked. Please sign in with your credentials.',
      });
      return;
    }
    const { username, password } = (req.body ?? {}) as {
      username?: unknown;
      password?: unknown;
    };
    if (typeof username !== 'string' || typeof password !== 'string') {
      res.status(400).json({ error: 'Username and password are required.' });
      return;
    }
    if (!username.trim() || username.trim().length < 2) {
      res.status(400).json({ error: 'Username must be at least 2 characters.' });
      return;
    }
    if (password.length < 8) {
      res.status(400).json({ error: 'Password must be at least 8 characters.' });
      return;
    }
    const ok = bootstrapAdmin(username, password);
    if (!ok) {
      res.status(403).json({ error: 'Could not complete initial setup.' });
      return;
    }
    const token = issueSessionCookie(req, res, username.trim());
    res.json({ authenticated: true, username: username.trim(), sessionToken: token });
  });

  router.post('/auth/login', (req: Request, res: Response) => {
    const ip = getClientIp(req);
    const limit = checkLoginRateLimit(ip);
    if (!limit.allowed) {
      res.status(429).json({
        error: `Too many failed attempts. Please wait ${limit.retryAfterSec ?? 60} seconds and try again.`,
      });
      return;
    }

    if (!isAuthReady()) {
      res.status(503).json({
        error:
          'Server credentials are not configured yet. Set ADMIN_USERNAME and ADMIN_PASSWORD in your environment secrets.',
      });
      return;
    }

    const { username, password } = (req.body ?? {}) as {
      username?: unknown;
      password?: unknown;
    };
    if (typeof username !== 'string' || typeof password !== 'string' || !username.trim() || !password) {
      res.status(400).json({ error: 'Enter both username and password.' });
      return;
    }

    if (!verifyCredentials(username, password)) {
      recordLoginFailure(ip);
      res.status(401).json({ error: 'Invalid username or password.' });
      return;
    }
    clearLoginFailures(ip);
    const token = issueSessionCookie(req, res, username.trim());
    res.json({ authenticated: true, username: username.trim(), sessionToken: token });
  });

  router.post('/auth/logout', (req: Request, res: Response) => {
    clearSessionCookie(req, res);
    res.json({ authenticated: false });
  });

  // ---- Everything below requires a valid signed session cookie ----
  router.use(requireAuth);

  router.get('/studio/config', (_req: AuthedRequest, res: Response) => {
    const env = getEnv();
    const config: StudioConfig = {
      githubConfigured: isGitHubConfigured(),
      geminiConfigured: isGeminiConfigured(),
      vercelConfigured: isVercelConfigured(),
      owner: env.githubOwner,
      repo: env.githubRepo,
      branch: env.githubBranch,
      liveSiteUrl: env.liveSiteUrl,
      imageMode: 'svg',
    };
    res.json(config);
  });

  router.get('/studio/schema', async (req: AuthedRequest, res: Response) => {
    const requestedMode = String(req.query.mode ?? '') as OccasionMode;
    const mode: OccasionMode = VALID_MODES.has(requestedMode) ? requestedMode : 'Daily Flirt';

    if (!isGitHubConfigured()) {
      res.json({
        exists: false,
        source: 'default',
        schema: getDefaultSchemaForMode(mode),
      });
      return;
    }

    try {
      const schemaFile = await getFileContent('studio-schema.json');
      if (schemaFile) {
        const parsed = JSON.parse(schemaFile.content) as StudioSchema;
        if (parsed && Array.isArray(parsed.fields) && parsed.fields.length > 0) {
          res.json({
            exists: true,
            source: 'repo',
            schema: parsed,
          });
          return;
        }
      }
      res.json({
        exists: false,
        source: 'default',
        schema: getDefaultSchemaForMode(mode),
      });
    } catch (err) {
      res.json({
        exists: false,
        source: 'default',
        schema: getDefaultSchemaForMode(mode),
        warning: err instanceof Error ? err.message : 'Unable to read studio-schema.json from repo.',
      });
    }
  });

  router.post('/studio/schema-sync', async (req: AuthedRequest, res: Response) => {
    try {
      if (!isGitHubConfigured()) {
        res.status(400).json({
          error: 'GitHub is not configured. Set GITHUB_TOKEN, GITHUB_OWNER, and GITHUB_REPO first.',
        });
        return;
      }
      const { commit } = (req.body ?? {}) as { commit?: boolean };
      const files = await getMultipleFiles([
        'src/App.tsx',
        'src/data/defaults.ts',
        'index.html',
        'src/index.css',
      ]);
      if (Object.keys(files).length === 0) {
        res.status(404).json({
          error:
            'Could not find src/App.tsx, src/data/defaults.ts, or index.html in the target repository.',
        });
        return;
      }

      const schema = await syncSchemaFromRepo(files);
      let committed = false;
      let commitSha: string | undefined;

      if (commit) {
        const existing = await getFileContent('studio-schema.json');
        const result = await atomicCommit({
          message: `Sync studio-schema.json for ${schema.siteType}`,
          changes: [
            {
              path: 'studio-schema.json',
              action: existing ? 'modify' : 'add',
              content: JSON.stringify(schema, null, 2),
              encoding: 'utf-8',
              reason: `Synced form schema from live repository (${schema.siteType})`,
            },
          ],
        });
        committed = true;
        commitSha = result.shortSha;
      }

      res.json({ schema, committed, commitSha });
    } catch (err) {
      sendError(res, 500, err, 'Failed to sync form schema from the live site.');
    }
  });

  router.post('/suggest-fields', async (req: AuthedRequest, res: Response) => {
    try {
      const { description } = (req.body ?? {}) as { description?: unknown };
      if (typeof description !== 'string' || description.trim().length < 4) {
        res.status(400).json({ error: 'Please describe your event in a few words first.' });
        return;
      }
      const suggestion = await suggestCustomFields(description.trim());
      res.json(suggestion);
    } catch (err) {
      sendError(res, 500, err, 'Failed to suggest custom form fields.');
    }
  });

  router.post('/form-generate', async (req: AuthedRequest, res: Response) => {
    try {
      const {
        mode,
        formData,
        customEventDescription,
        includeIllustration,
        activeSchema,
      } = (req.body ?? {}) as {
        mode?: OccasionMode;
        formData?: Record<string, string>;
        customEventDescription?: string;
        includeIllustration?: boolean;
        activeSchema?: StudioSchema;
      };

      const safeMode: OccasionMode =
        mode && VALID_MODES.has(mode) ? mode : 'Daily Flirt';
      const safeFormData: Record<string, string> = {};
      if (formData && typeof formData === 'object') {
        for (const [k, v] of Object.entries(formData)) {
          if (typeof k === 'string' && typeof v === 'string') {
            safeFormData[k.slice(0, 60)] = v.slice(0, 2000);
          }
        }
      }

      let repoFiles: Record<string, string> = {};
      if (isGitHubConfigured()) {
        repoFiles = await getMultipleFiles([
          'src/data/defaults.ts',
          'src/index.css',
          'index.html',
          'studio-schema.json',
        ]);
      }

      const result = await generateDailyFormUpdate({
        mode: safeMode,
        formData: safeFormData,
        customEventDescription:
          typeof customEventDescription === 'string'
            ? customEventDescription.slice(0, 800)
            : undefined,
        includeIllustration: Boolean(includeIllustration),
        repoFiles,
        activeSchema,
      });

      res.json(result);
    } catch (err) {
      sendError(res, 500, err, 'Failed to generate preview update.');
    }
  });

  router.post('/studio-chat', async (req: AuthedRequest, res: Response) => {
    try {
      if (!isGitHubConfigured()) {
        res.status(400).json({
          error: 'GitHub is not configured yet. Set GITHUB_TOKEN, GITHUB_OWNER, and GITHUB_REPO to edit the repository.',
        });
        return;
      }

      const { instruction, history, stagedDraft } = (req.body ?? {}) as {
        instruction?: unknown;
        history?: Array<{ role: 'user' | 'assistant'; content: string }>;
        stagedDraft?: FileChange[];
      };

      if (typeof instruction !== 'string' || !instruction.trim()) {
        res.status(400).json({ error: 'Enter an instruction for the AI Studio.' });
        return;
      }

      const tree = await getRepoTree();
      const treePaths = tree.map((item) => item.path);

      // Select relevant text source files up to a sensible context budget
      const prioritized = treePaths.filter((p) => {
        if (p === 'index.html' || p === 'studio-schema.json' || p === 'package.json') return true;
        if (p.startsWith('src/') && /\.(tsx?|css|json)$/i.test(p)) return true;
        return false;
      });
      const filesToLoad = prioritized.slice(0, 12);
      const repoFiles = await getMultipleFiles(filesToLoad);

      const safeHistory = Array.isArray(history)
        ? history
            .filter((m) => (m?.role === 'user' || m?.role === 'assistant') && typeof m.content === 'string')
            .slice(-10)
            .map((m) => ({ role: m.role, content: m.content.slice(0, 3000) }))
        : [];

      const safeDraft = Array.isArray(stagedDraft)
        ? stagedDraft.filter((c) => typeof c?.path === 'string' && typeof c?.action === 'string')
        : [];

      const result = await runStudioChat({
        instruction: instruction.trim().slice(0, 4000),
        history: safeHistory,
        repoTreePaths: treePaths,
        repoFiles,
        stagedDraft: safeDraft,
      });

      res.json(result);
    } catch (err) {
      sendError(res, 500, err, 'Failed to process studio instruction.');
    }
  });

  router.post('/publish', async (req: AuthedRequest, res: Response) => {
    try {
      const { changes, message, mode, branchName } = (req.body ?? {}) as {
        changes?: FileChange[];
        message?: string;
        mode?: 'live' | 'preview-branch';
        branchName?: string;
      };

      if (!Array.isArray(changes) || changes.length === 0) {
        res.status(400).json({ error: 'No staged changes to publish.' });
        return;
      }

      // Validate every file path before calling GitHub
      const sanitizedChanges: FileChange[] = changes.map((c) => {
        const safePath = validateRepoPath(String(c.path ?? ''));
        if (c.action !== 'modify' && c.action !== 'add' && c.action !== 'delete') {
          throw new Error(`Invalid action for ${safePath}.`);
        }
        return {
          path: safePath,
          action: c.action,
          content: c.action === 'delete' ? '' : String(c.content ?? ''),
          encoding: c.encoding === 'base64' ? 'base64' : 'utf-8',
          reason: String(c.reason ?? 'Updated via Private Site Studio').slice(0, 200),
        };
      });

      const isPreviewBranch = mode === 'preview-branch';
      const defaultPreviewBranch = `preview/studio-${new Date()
        .toISOString()
        .slice(0, 16)
        .replace(/[:T]/g, '-')}`;
      const targetBranch = isPreviewBranch
        ? validateBranchName(branchName?.trim() || defaultPreviewBranch)
        : undefined;

      const commitResult = await atomicCommit({
        message: (message ?? 'Update site via Private Site Studio').trim().slice(0, 180),
        changes: sanitizedChanges,
        targetBranch,
        createBranch: isPreviewBranch,
      });

      res.json(commitResult);
    } catch (err) {
      sendError(res, 500, err, 'Failed to commit changes to GitHub.');
    }
  });

  router.get('/history', async (req: AuthedRequest, res: Response) => {
    try {
      if (!isGitHubConfigured()) {
        res.json({ configured: false, commits: [] });
        return;
      }
      const limit = Number(req.query.limit ?? 25);
      const commits = await getCommits(Number.isFinite(limit) ? limit : 25);
      res.json({ configured: true, commits });
    } catch (err) {
      sendError(res, 500, err, 'Failed to load commit history.');
    }
  });

  router.post('/revert', async (req: AuthedRequest, res: Response) => {
    try {
      const { sha } = (req.body ?? {}) as { sha?: unknown };
      if (typeof sha !== 'string' || !sha.trim()) {
        res.status(400).json({ error: 'Commit SHA is required.' });
        return;
      }
      const result = await revertToCommit(sha.trim());
      res.json(result);
    } catch (err) {
      sendError(res, 500, err, 'Failed to revert repository to the selected version.');
    }
  });

  router.get('/deployment', async (_req: AuthedRequest, res: Response) => {
    try {
      const status = await getLatestDeployment();
      res.json(status);
    } catch (err) {
      sendError(res, 500, err, 'Failed to fetch Vercel deployment status.');
    }
  });

  router.get('/repo-files', async (req: AuthedRequest, res: Response) => {
    try {
      if (!isGitHubConfigured()) {
        res.json({ configured: false, files: [] });
        return;
      }
      const singlePath = typeof req.query.path === 'string' ? req.query.path.trim() : '';
      if (singlePath) {
        const file = await getFileContent(singlePath);
        if (!file) {
          res.status(404).json({ error: `File "${singlePath}" not found.` });
          return;
        }
        res.json({ configured: true, file });
        return;
      }
      const files = await getRepoTree();
      res.json({ configured: true, files });
    } catch (err) {
      sendError(res, 500, err, 'Failed to list repository files.');
    }
  });

  return router;
}
