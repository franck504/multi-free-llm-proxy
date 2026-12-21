import { describe, expect, it } from 'vitest';
import { capMaxTokens, modelRegistry, resolveModelRoutes, sanitizeProviderParameters } from '../src/models/registry';
import type { OpenAIChatRequest } from '../src/types/openai';

const request: OpenAIChatRequest = {
  model: 'sonnet',
  messages: [{ role: 'user', content: 'Bonjour' }],
  max_tokens: 100,
};

describe('model registry', () => {
  it('resolves an alias to its ordered provider-aware chain', () => {
    const routes = resolveModelRoutes('haiku', request);
    expect(routes.map((route) => route.upstreamModel)).toEqual([
      'openai/gpt-oss-20b',
      'gemini-3.5-flash-lite',
      'nvidia/nemotron-3.5-lightning-30b-a3b',
      'openrouter/free',
    ]);
    expect(routes.map((route) => route.provider)).toEqual(['groq', 'gemini-ai-studio', 'nvidia-nim', 'openrouter']);
  });

  it('supports explicit provider/model syntax with model IDs containing slashes', () => {
    const routes = resolveModelRoutes('openrouter/prime-intellect/intellect-4:free', request);
    expect(routes).toEqual([
      expect.objectContaining({ provider: 'openrouter', upstreamModel: 'prime-intellect/intellect-4:free' }),
    ]);
  });

  it('filters models that cannot handle an image request', () => {
    const imageRequest: OpenAIChatRequest = {
      ...request,
      messages: [{ role: 'user', content: [{ type: 'text', text: 'Décris cette image' }, { type: 'image_url', image_url: { url: 'https://example.test/image.png' } }] }],
    };
    const routes = resolveModelRoutes('opus', imageRequest);
    expect(routes.map((route) => route.upstreamModel)).toEqual(['gemini-3.8-flash']);
  });

  it('caps max_tokens when the selected model publishes an output limit', () => {
    const route = resolveModelRoutes('openrouter/prime-intellect/intellect-4:free', request)[0];
    const capped = capMaxTokens({ ...request, max_tokens: 200_000 }, route.capabilities);
    expect(capped.max_tokens).toBe(131_072);
  });

  it('removes parameters documented as unsupported by Gemini models', () => {
    const route = resolveModelRoutes('gemini-ai-studio/gemini-3.8-flash', {
      ...request,
      temperature: 0.2,
      top_p: 0.8,
      top_k: 40,
    })[0];
    const sanitized = sanitizeProviderParameters({ ...request, temperature: 0.2, top_p: 0.8, top_k: 40 }, route.capabilities);
    expect(sanitized.temperature).toBeUndefined();
    expect(sanitized.top_p).toBeUndefined();
    expect(sanitized.top_k).toBeUndefined();
  });

  it('keeps runtime-validated Groq and Gemini IDs in the active registry', () => {
    const ids = modelRegistry().map((model) => model.id);
    expect(ids).toEqual(expect.arrayContaining([
      'openai/gpt-oss-safeguard-20b',
      'allam-2-7b',
      'gemini-3-flash-preview',
    ]));
  });
});
