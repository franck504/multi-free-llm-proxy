import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { hashAdminPassword } from '../src/security/admin-auth';
import { D1AccountStore } from '../src/security/account-store';
import { D1AccessTokenStore } from '../src/security/access-token';
import { FakeD1 } from './fixtures/fake-d1';
import { standardResponse } from './fixtures/openai-responses';

const masterKey = btoa('01234567890123456789012345678901');

describe('admin routes', () => {
  it('authenticates, enforces CSRF, tests keys before storing, and never returns a key', async () => {
    const db = new FakeD1();
    const passwordHash = await hashAdminPassword('admin-password', 10_000);
    const upstreamCalls: string[] = [];
    const app = createApp({
      fetchImpl: async (input, init) => {
        upstreamCalls.push(`${init?.method ?? 'GET'} ${String(input)}`);
        return new Response(JSON.stringify({ data: [] }), { status: 200 });
      },
    });
    const env = {
      DB: db as any,
      MASTER_KEY: masterKey,
      ADMIN_PASSWORD_HASH: passwordHash,
      SESSION_SECRET: 'session-secret',
    };

    const login = await app.request('/admin/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ password: 'admin-password' }),
    }, env);
    expect(login.status).toBe(200);
    const { csrfToken } = await login.json() as { csrfToken: string };
    const cookie = login.headers.get('set-cookie');
    expect(cookie).toContain('admin_session=');

    const accounts = await app.request('/admin/accounts', { headers: { cookie: cookie! } }, env);
    expect(accounts.status).toBe(200);
    expect(await accounts.json()).toEqual({ data: [] });

    const models = await app.request('/admin/models', { headers: { cookie: cookie! } }, env);
    expect(models.status).toBe(200);
    expect(await models.json()).toMatchObject({
      aliases: expect.objectContaining({ haiku: expect.any(Array) }),
      models: expect.arrayContaining([expect.objectContaining({ id: 'whisper-large-v3', kind: 'audio-transcription' })]),
    });

    const forbidden = await app.request('/admin/accounts', {
      method: 'POST',
      headers: { cookie: cookie!, 'content-type': 'application/json' },
      body: JSON.stringify({ id: 'groq-1', provider: 'groq', apiKey: 'provider-secret' }),
    }, env);
    expect(forbidden.status).toBe(403);

    const created = await app.request('/admin/accounts', {
      method: 'POST',
      headers: { cookie: cookie!, 'x-csrf-token': csrfToken, 'content-type': 'application/json' },
      body: JSON.stringify({ id: 'groq-1', provider: 'groq', apiKey: 'provider-secret' }),
    }, env);
    expect(created.status).toBe(201);
    const createdBody = await created.text();
    expect(createdBody).not.toContain('provider-secret');
    expect(upstreamCalls).toEqual(['GET https://api.groq.com/openai/v1/models']);

    const settings = await app.request('/admin/settings', {
      method: 'PUT',
      headers: { cookie: cookie!, 'x-csrf-token': csrfToken, 'content-type': 'application/json' },
      body: JSON.stringify({ emergency_stop: true, provider_order: ['groq', 'openrouter'], forbidden_secret: 'nope' }),
    }, env);
    expect(settings.status).toBe(400);

    const savedSettings = await app.request('/admin/settings', {
      method: 'PUT',
      headers: { cookie: cookie!, 'x-csrf-token': csrfToken, 'content-type': 'application/json' },
      body: JSON.stringify({ emergency_stop: true, provider_order: ['groq', 'openrouter'] }),
    }, env);
    expect(savedSettings.status).toBe(200);
    const activity = await app.request('/admin/activity', { headers: { cookie: cookie! } }, env);
    expect(activity.status).toBe(200);
    expect((await activity.json() as { data: Array<{ type: string }> }).data.map((event) => event.type)).toContain('account_created');
  });

  it('rotates the D1 access token and accepts it on the proxy route', async () => {
    const db = new FakeD1();
    const passwordHash = await hashAdminPassword('admin-password', 10_000);
    const app = createApp({
      fetchImpl: async () => new Response(JSON.stringify(standardResponse), { headers: { 'content-type': 'application/json' } }),
    });
    const env = {
      DB: db as any,
      MASTER_KEY: masterKey,
      ADMIN_PASSWORD_HASH: passwordHash,
      SESSION_SECRET: 'session-secret',
    };
    await new D1AccountStore(db as any, masterKey).create({
      id: 'default-account', provider: 'openai-compatible', baseUrl: 'https://provider.example/v1', apiKey: 'provider-secret',
    });
    const login = await app.request('/admin/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ password: 'admin-password' }),
    }, env);
    const cookie = login.headers.get('set-cookie')!;
    const csrfToken = (await login.json() as { csrfToken: string }).csrfToken;
    const rotated = await app.request('/admin/token', {
      method: 'POST',
      headers: { cookie, 'x-csrf-token': csrfToken, 'content-type': 'application/json' },
      body: JSON.stringify({ token: 'rotated-access-token' }),
    }, env);
    expect(rotated.status).toBe(200);
    expect(await new D1AccessTokenStore(db as any).verify('rotated-access-token')).toBe(true);

    const response = await app.request('/v1/messages', {
      method: 'POST',
      headers: { authorization: 'Bearer rotated-access-token', 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'sonnet', max_tokens: 10, messages: [{ role: 'user', content: 'Bonjour' }] }),
    }, env);
    expect(response.status).toBe(200);
  });
});
