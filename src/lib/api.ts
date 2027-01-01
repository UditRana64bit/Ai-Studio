export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

let unauthorizedHandler: (() => void) | null = null;
// Held strictly in JS memory (never localStorage/sessionStorage) so strict iframes
// that block cookies still stay signed in across dashboard tabs.
let memorySessionToken: string | null = null;

export function setUnauthorizedHandler(handler: () => void): void {
  unauthorizedHandler = handler;
}

export function setMemorySessionToken(token: string | null): void {
  memorySessionToken = token;
}

export async function apiRequest<T>(
  path: string,
  options: RequestInit = {}
): Promise<T> {
  const headers: Record<string, string> = {
    'X-Requested-With': 'PrivateSiteStudio',
    ...(options.headers as Record<string, string> | undefined),
  };

  if (memorySessionToken && !headers.Authorization) {
    headers.Authorization = `Bearer ${memorySessionToken}`;
  }

  if (options.body && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }

  const res = await fetch(path, {
    ...options,
    credentials: 'include',
    cache: 'no-store',
    headers,
  });

  if (res.status === 401 && !path.startsWith('/api/auth/')) {
    memorySessionToken = null;
    unauthorizedHandler?.();
  }

  let data: unknown = null;
  const contentType = res.headers.get('content-type') ?? '';
  if (contentType.includes('application/json')) {
    data = await res.json().catch(() => null);
  } else {
    const text = await res.text().catch(() => '');
    data = text ? { error: text } : null;
  }

  if (!res.ok) {
    const rawMsg =
      (data && typeof data === 'object' && 'error' in data && typeof (data as { error: unknown }).error === 'string'
        ? (data as { error: string }).error
        : null) || `Request failed (${res.status})`;
    const msg = rawMsg.includes('FUNCTION_INVOCATION_TIMEOUT')
      ? 'The AI request took longer than Vercel’s timeout limit. Try again, or enable Fluid Compute / higher maxDuration in Vercel Project Settings → Functions.'
      : rawMsg;
    throw new ApiError(msg, res.status);
  }

  return data as T;
}
