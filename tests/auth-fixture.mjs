import { createHmac, pbkdf2Sync, randomBytes } from 'node:crypto';

// Test-only account and key material. Production does not import this module.
export const syntheticUsername = 'synthetic-reviewer';
export const syntheticPassword = 'synthetic-password-for-offline-tests';
export const syntheticSalt = '11'.repeat(16);
export const syntheticPasswordHash = `pbkdf2-sha256$100000$${syntheticSalt}$${pbkdf2Sync(syntheticPassword, Buffer.from(syntheticSalt, 'hex'), 100_000, 32, 'sha256').toString('hex')}`;
export const syntheticAuthBindings = {
  APP_LOGIN_USERNAME: syntheticUsername,
  APP_LOGIN_PASSWORD_HASH: syntheticPasswordHash,
  APP_SESSION_SECRET: '22'.repeat(32),
};
export const syntheticAuthConfig = {
  username: syntheticUsername,
  passwordHash: syntheticPasswordHash,
  sessionSecret: syntheticAuthBindings.APP_SESSION_SECRET,
};

// Supply signed fixtures to existing offline business-route tests, so their
// requests exercise the real auth guard before reaching their own test subject.
export function syntheticSessionCookie() {
  const now = Date.now();
  const payload = Buffer.from(JSON.stringify({
    v: 1, iat: now, exp: now + 8 * 60 * 60 * 1000,
    nonce: randomBytes(16).toString('base64url'),
  })).toString('base64url');
  const signature = createHmac('sha256', JSON.stringify(syntheticAuthConfig)).update(payload).digest('base64url');
  return `yuepian_session=${payload}.${signature}`;
}
