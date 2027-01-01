import crypto from 'crypto';
import type { Request, Response, NextFunction } from 'express';
import { getEnv, isAuthEnvConfigured } from './env.js';

const COOKIE_NAME = 'pss_session';
const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 7; // 7 days

// Process-scoped fallback signing key when SESSION_SECRET isn't configured in preview.
const ephemeralSecret = crypto.randomBytes(32).toString('hex');

// Optional in-memory one-time admin claim used ONLY when ADMIN_USERNAME / ADMIN_PASSWORD
// env vars are unset in preview. Always overridden as soon as env vars are configured.
let bootstrappedAdmin: {
  username: string;
  salt: string;
  passwordHash: string;
} | null = null;

// Lightweight login backoff map to deter brute-force attempts per IP.
const loginAttempts = new Map<string, { count: number; resetAt: number }>();

function getSigningSecret(): string {
  const env = getEnv();
  if (env.sessionSecret) return env.sessionSecret;
  if (env.adminUsername && env.adminPassword) {
    // Stable across serverless cold starts when SESSION_SECRET isn't explicitly set.
    return crypto
      .createHmac('sha256', env.adminPassword)
      .update(`private-site-studio-session:${env.adminUsername}`)
      .digest('hex');
  }
  return ephemeralSecret;
}

function sha256(value: string): Buffer {
  return crypto.createHash('sha256').update(value, 'utf8').digest();
}

export function timingSafeEqualStr(a: string, b: string): boolean {
  const hashA = sha256(a);
  const hashB = sha256(b);
  return crypto.timingSafeEqual(hashA, hashB);
}

export function canBootstrapAdmin(): boolean {
  return !isAuthEnvConfigured() && bootstrappedAdmin === null;
}

export function isAuthReady(): boolean {
  return isAuthEnvConfigured() || bootstrappedAdmin !== null;
}

export function bootstrapAdmin(username: string, password: string): boolean {
  if (!canBootstrapAdmin()) return false;
  const cleanUser = username.trim();
  if (!cleanUser || password.length < 8) return false;
  const salt = crypto.randomBytes(16).toString('hex');
  const passwordHash = crypto.scryptSync(password, salt, 64).toString('hex');
  bootstrappedAdmin = { username: cleanUser, salt, passwordHash };
  return true;
}

export function verifyCredentials(username: string, password: string): boolean {
  const env = getEnv();
  if (isAuthEnvConfigured()) {
    const userOk = timingSafeEqualStr(username.trim(), env.adminUsername);
    const passOk = timingSafeEqualStr(password, env.adminPassword);
    return userOk && passOk;
  }

  if (bootstrappedAdmin) {
    const derived = crypto
      .scryptSync(password, bootstrappedAdmin.salt, 64)
      .toString('hex');
    const userOk = timingSafeEqualStr(username.trim(), bootstrappedAdmin.username);
    const passOk = timingSafeEqualStr(derived, bootstrappedAdmin.passwordHash);
    return userOk && passOk;
  }

  return false;
}

export function checkLoginRateLimit(ip: string): { allowed: boolean; retryAfterSec?: number } {
  const now = Date.now();
  const entry = loginAttempts.get(ip);
  if (!entry || now > entry.resetAt) {
    return { allowed: true };
  }
  if (entry.count >= 8) {
    return {
      allowed: false,
      retryAfterSec: Math.max(1, Math.ceil((entry.resetAt - now) / 1000)),
    };
  }
  return { allowed: true };
}

export function recordLoginFailure(ip: string): void {
  const now = Date.now();
  const entry = loginAttempts.get(ip);
  if (!entry || now > entry.resetAt) {
    loginAttempts.set(ip, { count: 1, resetAt: now + 1000 * 60 * 10 });
  } else {
    entry.count += 1;
  }
}

export function clearLoginFailures(ip: string): void {
  loginAttempts.delete(ip);
}

interface SessionPayload {
  u: string;
  exp: number;
}

function signToken(payload: SessionPayload): string {
  const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', getSigningSecret())
    .update(body)
    .digest('base64url');
  return `${body}.${sig}`;
}

function verifyToken(token: string): SessionPayload | null {
  if (!token || !token.includes('.')) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [body, sig] = parts;
  const expected = crypto
    .createHmac('sha256', getSigningSecret())
    .update(body)
    .digest('base64url');
  if (!timingSafeEqualStr(sig, expected)) return null;
  try {
    const payload = JSON.parse(
      Buffer.from(body, 'base64url').toString('utf8')
    ) as SessionPayload;
    if (typeof payload.u !== 'string' || typeof payload.exp !== 'number') return null;
    if (Date.now() > payload.exp) return null;
    return payload;
  } catch {
    return null;
  }
}

export function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const pair of cookieHeader.split(';')) {
    const idx = pair.indexOf('=');
    if (idx === -1) continue;
    const key = pair.slice(0, idx).trim();
    const val = pair.slice(idx + 1).trim();
    try {
      out[key] = decodeURIComponent(val);
    } catch {
      out[key] = val;
    }
  }
  return out;
}

function isCrossSiteIframe(req: Request): boolean {
  const dest = String(req.headers['sec-fetch-dest'] ?? '');
  const site = String(req.headers['sec-fetch-site'] ?? '');
  return dest === 'iframe' || site === 'cross-site';
}

function isHttpsRequest(req: Request): boolean {
  const proto = String(req.headers['x-forwarded-proto'] ?? '').split(',')[0].trim();
  return req.secure || proto === 'https' || getEnv().isProduction;
}

function buildCookieString(req: Request, value: string, maxAgeSeconds: number): string {
  const secure = isHttpsRequest(req);
  const crossSite = isCrossSiteIframe(req);
  const parts = [
    `${COOKIE_NAME}=${value}`,
    'Path=/',
    'HttpOnly',
    `Max-Age=${maxAgeSeconds}`,
  ];
  if (crossSite && secure) {
    // Allow session cookies inside HTTPS preview iframes
    parts.push('SameSite=None', 'Secure', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
    if (secure) parts.push('Secure');
  }
  return parts.join('; ');
}

export function issueSessionCookie(req: Request, res: Response, username: string): string {
  const token = signToken({
    u: username,
    exp: Date.now() + SESSION_TTL_MS,
  });
  res.setHeader('Set-Cookie', buildCookieString(req, token, Math.floor(SESSION_TTL_MS / 1000)));
  return token;
}

export function clearSessionCookie(req: Request, res: Response): void {
  res.setHeader('Set-Cookie', buildCookieString(req, '', 0));
}

export function getSessionUser(req: Request): string | null {
  // 1. Primary: verified HttpOnly signed session cookie
  const cookies = parseCookies(req.headers.cookie);
  const rawCookie = cookies[COOKIE_NAME];
  if (rawCookie) {
    const verified = verifyToken(rawCookie);
    if (verified) return verified.u;
  }

  // 2. Fallback for strict iframes that block third-party cookies: in-memory Bearer token
  const authHeader = String(req.headers.authorization ?? '');
  if (authHeader.startsWith('Bearer ')) {
    const bearer = authHeader.slice(7).trim();
    if (bearer) {
      const verified = verifyToken(bearer);
      if (verified) return verified.u;
    }
  }

  return null;
}

function verifyCsrf(req: Request): boolean {
  const method = req.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return true;

  // Accept explicit custom header from our same-origin SPA fetch wrapper
  const requestedWith = String(req.headers['x-requested-with'] ?? '');
  if (requestedWith === 'PrivateSiteStudio') return true;

  // Fallback to Origin matching Host / X-Forwarded-Host
  const origin = String(req.headers.origin ?? '');
  const host = String(req.headers['x-forwarded-host'] ?? req.headers.host ?? '')
    .split(',')[0]
    .trim();
  if (!origin || !host) return false;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

export interface AuthedRequest extends Request {
  studioUser?: string;
}

export function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
  const user = getSessionUser(req);
  if (!user) {
    res.status(401).json({ error: 'Authentication required. Please sign in.' });
    return;
  }
  if (!verifyCsrf(req)) {
    res.status(403).json({ error: 'Request verification failed.' });
    return;
  }
  req.studioUser = user;
  next();
}
