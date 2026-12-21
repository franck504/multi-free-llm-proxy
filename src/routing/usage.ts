export type UsageRecord = {
  hourStart: number;
  accountId: string;
  modelId: string;
  requests: number;
  inputTokens: number;
  outputTokens: number;
  errors: number;
  failovers: number;
};

export function usageHourStart(now = Date.now()) {
  return Math.floor(now / 3_600_000) * 3_600_000;
}
