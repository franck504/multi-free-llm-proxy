import Anthropic from '@anthropic-ai/sdk';
import { describe, expect, it } from 'vitest';
import { createApp, type Env } from '../src/app';
import { standardResponse, streamChunks } from './fixtures/openai-responses';

const env: Env = {
  ACCESS_TOKEN: 'test-token',
  OPENAI_API_KEY: 'provider-secret',
  OPENAI_BASE_URL: 'https://provider.example/v1',
  DEFAULT_MODEL: 'provider-model',
};

function providerFetch(response: unknown, status = 200): typeof fetch {
  return async (_input, init) => {
    expect(init?.method).toBe('POST');
    expect(new Headers(init?.headers).get('authorization')).toBe('Bearer provider-secret');
    return new Response(JSON.stringify(response), {
      status,
      headers: { 'content-type': 'application/json' },
    });
  };
}

describe('Anthropic SDK contract', () => {
  it('creates a standard message through the proxy', async () => {
    const app = createApp({ fetchImpl: providerFetch(standardResponse) });
    const client = new Anthropic({
      apiKey: 'test-token',
      baseURL: 'https://proxy.example',
      fetch: async (input, init) => app.fetch(new Request(input, init), env),
    });

    const message = await client.messages.create({
      model: 'sonnet',
      max_tokens: 100,
      messages: [{ role: 'user', content: 'Bonjour' }],
    });

    expect(message.model).toBe('sonnet');
    expect(message.content[0]).toEqual({ type: 'text', text: 'Bonjour depuis le fournisseur.' });
    expect(message.stop_reason).toBe('end_turn');
  });

  it('supports streaming message events', async () => {
    const payload = `${streamChunks.map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`).join('')}data: [DONE]\n\n`;
    const app = createApp({
      fetchImpl: async () => new Response(payload, { headers: { 'content-type': 'text/event-stream' } }),
    });
    const client = new Anthropic({
      apiKey: 'test-token',
      baseURL: 'https://proxy.example',
      fetch: async (input, init) => app.fetch(new Request(input, init), env),
    });

    const text: string[] = [];
    for await (const event of client.messages.stream({
      model: 'haiku',
      max_tokens: 100,
      messages: [{ role: 'user', content: 'Bonjour' }],
    })) {
      if (event.type === 'content_block_delta' && event.delta.type === 'text_delta') text.push(event.delta.text);
    }

    expect(text.join('')).toBe('Bonjour en streaming.');
  });

  it('rejects requests without the access token', async () => {
    const app = createApp({ fetchImpl: providerFetch(standardResponse) });
    const response = await app.request('/v1/messages', { method: 'POST', body: '{}' }, env);
    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({ error: { type: 'authentication_error' } });
  });

  it('returns a generic server error for invalid account configuration', async () => {
    const app = createApp({ fetchImpl: providerFetch(standardResponse) });
    const response = await app.request('/v1/messages', {
      method: 'POST',
      headers: { authorization: 'Bearer test-token', 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'sonnet', max_tokens: 10, messages: [{ role: 'user', content: 'Bonjour' }] }),
    }, { ...env, ACCOUNT_POOL_JSON: '{"apiKey":"do-not-leak"' });

    expect(response.status).toBe(500);
    expect(await response.text()).not.toContain('do-not-leak');
  });

  it('serves the admin UI through the Cloudflare asset binding', async () => {
    const app = createApp();
    const response = await app.request('/admin', {}, {
      ...env,
      ASSETS: { fetch: async () => new Response('<html>admin</html>', { headers: { 'content-type': 'text/html' } }) } as any,
    });
    expect(response.status).toBe(200);
    expect(await response.text()).toContain('admin');
    expect(response.headers.get('content-security-policy')).toContain("default-src 'self'");
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    expect(response.headers.get('cache-control')).toBe('no-store');
  });
});
