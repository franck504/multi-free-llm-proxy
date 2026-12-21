import { describe, expect, it } from 'vitest';
import {
  adminCookieName,
  clearAdminCookie,
  createAdminSession,
  hashAdminPassword,
  setAdminCookie,
  verifyAdminPassword,
  verifyAdminSession,
} from '../src/security/admin-auth';

describe('admin authentication primitives', () => {
  it('hashes and verifies a password with PBKDF2', async () => {
    const encoded = await hashAdminPassword('correct-password', 10_000);
    expect(encoded.startsWith('pbkdf2-sha256$10000$')).toBe(true);
    expect(await verifyAdminPassword('correct-password', encoded)).toBe(true);
    expect(await verifyAdminPassword('wrong-password', encoded)).toBe(false);
    expect(encoded).not.toContain('correct-password');
  });

  it('creates an expiring signed session with a CSRF token', async () => {
    const session = await createAdminSession('session-secret', 60, 1_000);
    expect(session.csrfToken).toHaveLength(32);
    expect(await verifyAdminSession(session.value, 'session-secret', 2_000)).toMatchObject({ csrfToken: session.csrfToken });
    expect(await verifyAdminSession(session.value, 'wrong-secret', 2_000)).toBeNull();
    expect(await verifyAdminSession(session.value, 'session-secret', 61_001)).toBeNull();
  });

  it('uses secure HttpOnly SameSite cookies and supports clearing them', () => {
    const cookie = setAdminCookie('signed-value', 3_600);
    expect(cookie).toContain(`${adminCookieName()}=signed-value`);
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('Secure');
    expect(cookie).toContain('SameSite=Strict');
    expect(clearAdminCookie()).toContain('Max-Age=0');
  });
});
