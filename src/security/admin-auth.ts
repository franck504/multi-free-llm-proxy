import { constantTimeEqual } from './crypto';

const PASSWORD_FORMAT = 'pbkdf2-sha256';
const DEFAULT_ITERATIONS = 100_000;
const SESSION_COOKIE = 'admin_session';

export type AdminSession = {
  csrfToken: string;
  expiresAt: number;
};

function base64Url(bytes: Uint8Array) {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(value: string) {
  try {
    const normalized = value.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (value.length % 4)) % 4);
    const binary = atob(normalized);
    return Uint8Array.from(binary, (character) => character.charCodeAt(0));
  } catch {
    return null;
  }
}

async function derivePassword(password: string, salt: Uint8Array, iterations: number) {
  const material = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: salt as BufferSource, iterations, hash: 'SHA-256' },
    material,
    256,
  ));
}

export async function hashAdminPassword(password: string, iterations = DEFAULT_ITERATIONS) {
  if (!password) throw new Error('Admin password cannot be empty');
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hash = await derivePassword(password, salt, iterations);
  return `${PASSWORD_FORMAT}$${iterations}$${base64Url(salt)}$${base64Url(hash)}`;
}

export async function verifyAdminPassword(password: string, encoded: string) {
  const parts = encoded.split('$');
  if (parts.length !== 4 || parts[0] !== PASSWORD_FORMAT) return false;
  const iterations = Number(parts[1]);
  const salt = fromBase64Url(parts[2]);
  const expected = fromBase64Url(parts[3]);
  if (!Number.isInteger(iterations) || iterations < 10_000 || !salt || !expected) return false;
  const actual = await derivePassword(password, salt, iterations);
  return constantTimeEqual(base64Url(actual), base64Url(expected));
}

async function sign(value: string, secret: string) {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  return base64Url(new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(value))));
}

export async function createAdminSession(secret: string, ttlSeconds = 3_600, now = Date.now()) {
  if (!secret) throw new Error('SESSION_SECRET cannot be empty');
  const csrfToken = base64Url(crypto.getRandomValues(new Uint8Array(24)));
  const session: AdminSession = { csrfToken, expiresAt: now + ttlSeconds * 1_000 };
  const payload = base64Url(new TextEncoder().encode(JSON.stringify(session)));
  return { value: `${payload}.${await sign(payload, secret)}`, ...session };
}

export async function verifyAdminSession(value: string | null, secret: string, now = Date.now()): Promise<AdminSession | null> {
  if (!value || !secret) return null;
  const [payload, signature] = value.split('.');
  if (!payload || !signature || !constantTimeEqual(signature, await sign(payload, secret))) return null;
  const bytes = fromBase64Url(payload);
  if (!bytes) return null;
  try {
    const session = JSON.parse(new TextDecoder().decode(bytes)) as AdminSession;
    if (typeof session.csrfToken !== 'string' || typeof session.expiresAt !== 'number' || now >= session.expiresAt) return null;
    return session;
  } catch {
    return null;
  }
}

export function setAdminCookie(value: string, maxAgeSeconds: number) {
  return `${SESSION_COOKIE}=${value}; Max-Age=${Math.max(0, Math.floor(maxAgeSeconds))}; Path=/admin; HttpOnly; Secure; SameSite=Strict`;
}

export function clearAdminCookie() {
  return `${SESSION_COOKIE}=; Max-Age=0; Path=/admin; HttpOnly; Secure; SameSite=Strict`;
}

export function adminCookieName() {
  return SESSION_COOKIE;
}
