import { timingSafeEqual } from 'node:crypto';

export const SESSION_COOKIE = 'yuepian_session';
export const SESSION_SECONDS = 8 * 60 * 60;
export const PASSWORD_ITERATIONS = 100_000;
const encoder = new TextEncoder();

export type LoginConfig = { username: string; passwordHash: string; sessionSecret: string };

// Only server bindings supply these values; there is no public fallback account.
export function loginConfig(environment: Record<string, unknown>): LoginConfig | null {
  const username = environment.APP_LOGIN_USERNAME;
  const passwordHash = environment.APP_LOGIN_PASSWORD_HASH;
  const sessionSecret = environment.APP_SESSION_SECRET;
  if (typeof username !== 'string' || !username || username.length > 128
    || typeof passwordHash !== 'string' || !/^pbkdf2-sha256\$100000\$[a-f0-9]{32}\$[a-f0-9]{64}$/.test(passwordHash)
    || typeof sessionSecret !== 'string' || !/^[a-f0-9]{64}$/.test(sessionSecret)) return null;
  return { username, passwordHash, sessionSecret };
}

function unhex(value: string) {
  return Uint8Array.from(value.match(/../g)!, byte => parseInt(byte, 16));
}

export async function verifyCredentials(config: LoginConfig, username: string, password: string) {
  const [, , salt, expected] = config.passwordHash.split('$');
  const key = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveBits']);
  const [actual, givenUser, expectedUser] = await Promise.all([
    crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', iterations: PASSWORD_ITERATIONS, salt: unhex(salt) }, key, 256),
    crypto.subtle.digest('SHA-256', encoder.encode(username)),
    crypto.subtle.digest('SHA-256', encoder.encode(config.username)),
  ]);
  // Both comparisons run even when the account name is wrong.
  const passwordMatches = timingSafeEqual(new Uint8Array(actual), unhex(expected));
  const usernameMatches = timingSafeEqual(new Uint8Array(givenUser), new Uint8Array(expectedUser));
  return passwordMatches && usernameMatches;
}

function base64url(value: Uint8Array) {
  return btoa(String.fromCharCode(...value)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function unbase64url(value: string) {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) throw new Error('Invalid encoding');
  const decoded = atob(value.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - value.length % 4) % 4));
  const bytes = Uint8Array.from(decoded, char => char.charCodeAt(0));
  if (base64url(bytes) !== value) throw new Error('Invalid encoding');
  return bytes;
}

async function signingKey(config: LoginConfig) {
  // Changing either credential or the random secret invalidates existing sessions.
  return crypto.subtle.importKey('raw', encoder.encode(JSON.stringify(config)), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}

export async function issueSession(config: LoginConfig, now = Date.now()) {
  const payload = base64url(encoder.encode(JSON.stringify({
    v: 1, iat: now, exp: now + SESSION_SECONDS * 1000,
    nonce: base64url(crypto.getRandomValues(new Uint8Array(16))),
  })));
  const signature = await crypto.subtle.sign('HMAC', await signingKey(config), encoder.encode(payload));
  return `${payload}.${base64url(new Uint8Array(signature))}`;
}

export async function verifySession(config: LoginConfig, token: string | undefined, now = Date.now()): Promise<{ expiresAt: number } | null> {
  if (!token || token.length > 1024) return null;
  try {
    const parts = token.split('.');
    if (parts.length !== 2) return null;
    const [payload, signature] = parts;
    const signatureBytes = unbase64url(signature);
    if (signatureBytes.length !== 32 || !await crypto.subtle.verify('HMAC', await signingKey(config), signatureBytes, encoder.encode(payload))) return null;
    const data = JSON.parse(new TextDecoder().decode(unbase64url(payload)));
    if (data?.v !== 1 || !Number.isSafeInteger(data.iat) || !Number.isSafeInteger(data.exp)
      || data.iat > now || data.exp <= now || data.exp - data.iat !== SESSION_SECONDS * 1000
      || typeof data.nonce !== 'string' || !/^[A-Za-z0-9_-]{22}$/.test(data.nonce)) return null;
    return { expiresAt: data.exp };
  } catch { return null; }
}

export function sessionFromCookie(cookie: string | null) {
  const matches = (cookie || '').split(';').map(part => part.trim()).filter(part => part.startsWith(`${SESSION_COOKIE}=`));
  return matches.length === 1 ? matches[0].slice(SESSION_COOKIE.length + 1) : undefined;
}

export function sessionCookie(request: Request, token: string, clear = false) {
  const url = new URL(request.url);
  const localHttp = url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  return `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${clear ? 0 : SESSION_SECONDS}${localHttp ? '' : '; Secure'}`;
}

export function isSameOrigin(request: Request) {
  return request.headers.get('origin') === new URL(request.url).origin
    && !['cross-site', 'same-site'].includes(request.headers.get('sec-fetch-site') || '');
}

// Bounded, best-effort per-IP throttling in this Worker isolate, not a global quota.
export function createLoginLimiter(maxEntries = 2048) {
  const attempts = new Map<string, { count: number; until: number }>();
  return {
    take(key: string, now = Date.now()) {
      for (const [ip, item] of attempts) if (item.until <= now) attempts.delete(ip);
      const item = attempts.get(key);
      if (!item && attempts.size >= maxEntries) return 60;
      const bucket = item || { count: 0, until: now + 15 * 60_000 };
      if (bucket.count >= 5) return Math.ceil((bucket.until - now) / 1000);
      bucket.count++;
      attempts.set(key, bucket);
      return 0;
    },
    clear(key: string) { attempts.delete(key); },
  };
}
