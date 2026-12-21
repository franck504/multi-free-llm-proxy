import type { PoolEnvironment, ProviderAccount } from './types';

export const SUPPORTED_PROVIDERS = ['openai-compatible', 'groq', 'openrouter', 'gemini-ai-studio', 'nvidia-nim'] as const;
export type SupportedProvider = (typeof SUPPORTED_PROVIDERS)[number];

const DEFAULT_BASE_URLS: Record<SupportedProvider, string | undefined> = {
  'openai-compatible': 'https://api.openai.com/v1',
  groq: 'https://api.groq.com/openai/v1',
  openrouter: 'https://openrouter.ai/api/v1',
  'gemini-ai-studio': 'https://generativelanguage.googleapis.com/v1beta/openai',
  'nvidia-nim': 'https://integrate.api.nvidia.com/v1',
};

export class AccountConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AccountConfigError';
  }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function provider(value: unknown, index: number): SupportedProvider {
  const selected = value ?? 'openai-compatible';
  if (typeof selected !== 'string' || !SUPPORTED_PROVIDERS.includes(selected as SupportedProvider)) {
    throw new AccountConfigError(`Unsupported provider at account index ${index}`);
  }
  return selected as SupportedProvider;
}

function positiveLimit(value: unknown, field: string, index: number): number | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'number' || !Number.isInteger(value) || value <= 0) {
    throw new AccountConfigError(`Invalid ${field} limit at account index ${index}`);
  }
  return value;
}

function limits(value: unknown, index: number) {
  if (value === undefined) return undefined;
  if (!isObject(value)) throw new AccountConfigError(`Invalid limits at account index ${index}`);
  const result = {
    rpm: positiveLimit(value.rpm, 'rpm', index),
    rpd: positiveLimit(value.rpd, 'rpd', index),
    tpm: positiveLimit(value.tpm, 'tpm', index),
  };
  return Object.fromEntries(Object.entries(result).filter(([, limit]) => limit !== undefined));
}

function baseUrl(value: unknown, selectedProvider: SupportedProvider, index: number) {
  const candidate = value ?? DEFAULT_BASE_URLS[selectedProvider];
  if (typeof candidate !== 'string' || !candidate) throw new AccountConfigError(`Missing baseUrl at account index ${index}`);
  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    throw new AccountConfigError(`Invalid baseUrl at account index ${index}`);
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new AccountConfigError(`Invalid baseUrl protocol at account index ${index}`);
  }
  return candidate.replace(/\/+$/, '');
}

function account(value: unknown, index: number): ProviderAccount {
  if (!isObject(value)) throw new AccountConfigError(`Invalid account at index ${index}`);
  if (typeof value.id !== 'string' || !value.id.trim()) throw new AccountConfigError(`Missing account id at index ${index}`);
  if (typeof value.apiKey !== 'string' || !value.apiKey) throw new AccountConfigError(`Missing API key at account index ${index}`);
  const selectedProvider = provider(value.provider, index);
  const status = value.status ?? 'active';
  if (status !== 'active' && status !== 'disabled' && status !== 'invalid') {
    throw new AccountConfigError(`Invalid account status at account index ${index}`);
  }
  if (value.email !== undefined && typeof value.email !== 'string') throw new AccountConfigError(`Invalid email at account index ${index}`);
  return {
    id: value.id.trim(),
    provider: selectedProvider,
    email: value.email as string | undefined,
    apiKey: value.apiKey,
    baseUrl: baseUrl(value.baseUrl, selectedProvider, index),
    status,
    limits: limits(value.limits, index),
  };
}

export function parseAccounts(env: PoolEnvironment): ProviderAccount[] {
  if (env.ACCOUNT_POOL !== undefined) return env.ACCOUNT_POOL;
  if (env.ACCOUNT_POOL_JSON !== undefined) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(env.ACCOUNT_POOL_JSON);
    } catch {
      throw new AccountConfigError('ACCOUNT_POOL_JSON must contain valid JSON');
    }
    if (!Array.isArray(parsed) || parsed.length === 0) throw new AccountConfigError('ACCOUNT_POOL_JSON must contain a non-empty array');
    const accounts = parsed.map(account);
    const ids = new Set<string>();
    for (const current of accounts) {
      if (ids.has(current.id)) throw new AccountConfigError(`Duplicate account id: ${current.id}`);
      ids.add(current.id);
    }
    return accounts;
  }

  if (!env.OPENAI_API_KEY) return [];
  return [{
    id: 'default',
    provider: 'openai-compatible',
    apiKey: env.OPENAI_API_KEY,
    baseUrl: baseUrl(env.OPENAI_BASE_URL, 'openai-compatible', 0),
    status: 'active',
  }];
}
