import type { OpenAIChatRequest } from '../types/openai';

export type AccountStatus = 'active' | 'disabled' | 'invalid';

export type AccountLimits = {
  rpm?: number;
  rpd?: number;
  tpm?: number;
};

export type ProviderAccount = {
  id: string;
  provider: string;
  email?: string;
  baseUrl: string;
  apiKey: string;
  status?: AccountStatus;
  limits?: AccountLimits;
};

export type QuotaReservation = {
  accountId: string;
  model: string;
  reservedTokens: number;
  reservedAt: number;
};

export type QuotaStatus = {
  accountId: string;
  model: string;
  rpmUsed: number;
  rpdUsed: number;
  tpmUsed: number;
  cooldownUntil: number | null;
  circuit: 'closed' | 'open';
  invalid: boolean;
};

export type RoutedResponse = {
  response: Response;
  provider: string;
  accountId: string;
  attempts: number;
};

export type PoolEnvironment = {
  ACCOUNT_POOL_JSON?: string;
  OPENAI_API_KEY?: string;
  OPENAI_BASE_URL?: string;
  DEFAULT_MODEL?: string;
  MAX_ATTEMPTS?: string;
  TTFT_TIMEOUT_MS?: string;
};

export type CompletionRequest = OpenAIChatRequest;
