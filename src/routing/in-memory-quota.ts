import type { AccountLimits, GlobalQuotaLimits, QuotaAccount, QuotaHints, QuotaReservation, QuotaStatus } from './types';

type CounterState = {
  requests: number[];
  tokens: Array<{ at: number; count: number }>;
  day: string;
  rpd: number;
  cooldownUntil: number | null;
  failures: number;
  circuitOpenUntil: number | null;
  invalid: boolean;
  remoteRemainingRequests?: number;
  remoteRemainingTokens?: number;
  remoteRequestsResetAt?: number;
  remoteTokensResetAt?: number;
};

export type QuotaSnapshot = Record<string, CounterState>;

function key(accountId: string, model: string) {
  return `${accountId}\u0000${model}`;
}

function utcDay(now: number) {
  return new Date(now).toISOString().slice(0, 10);
}

function clean(state: CounterState, now: number) {
  state.requests = state.requests.filter((timestamp) => timestamp > now - 60_000);
  state.tokens = state.tokens.filter((entry) => entry.at > now - 60_000);
  if (state.day !== utcDay(now)) {
    state.day = utcDay(now);
    state.rpd = 0;
  }
  if (state.cooldownUntil !== null && state.cooldownUntil <= now) state.cooldownUntil = null;
  if (state.circuitOpenUntil !== null && state.circuitOpenUntil <= now) state.circuitOpenUntil = null;
  if (state.remoteRequestsResetAt !== undefined && state.remoteRequestsResetAt <= now) {
    state.remoteRemainingRequests = undefined;
    state.remoteRequestsResetAt = undefined;
  }
  if (state.remoteTokensResetAt !== undefined && state.remoteTokensResetAt <= now) {
    state.remoteRemainingTokens = undefined;
    state.remoteTokensResetAt = undefined;
  }
}

function stateFor(snapshot: QuotaSnapshot, accountId: string, model: string, now: number): CounterState {
  const id = key(accountId, model);
  const current = snapshot[id];
  if (current) {
    clean(current, now);
    return current;
  }
  const state: CounterState = {
    requests: [],
    tokens: [],
    day: utcDay(now),
    rpd: 0,
    cooldownUntil: null,
    failures: 0,
    circuitOpenUntil: null,
    invalid: false,
  };
  snapshot[id] = state;
  return state;
}

function limitMargin(used: number, limit: number | undefined) {
  return limit && limit > 0 ? Math.max(0, (limit - used) / limit) : 1;
}

function availableMargin(state: CounterState, limits: AccountLimits | undefined) {
  const margins = [
    limitMargin(state.requests.length, limits?.rpm),
    limitMargin(state.rpd, limits?.rpd),
    limitMargin(state.tokens.reduce((sum, entry) => sum + entry.count, 0), limits?.tpm),
  ];
  if (limits?.rpm && state.remoteRemainingRequests !== undefined) {
    margins.push(Math.max(0, state.remoteRemainingRequests / limits.rpm));
  }
  if (limits?.tpm && state.remoteRemainingTokens !== undefined) {
    margins.push(Math.max(0, state.remoteRemainingTokens / limits.tpm));
  }
  return Math.min(...margins);
}

export class InMemoryQuotaStore {
  constructor(private readonly snapshot: QuotaSnapshot = {}) {}

  reserve(
    accounts: QuotaAccount[],
    model: string,
    estimatedTokens: number,
    excluded: Set<string> = new Set(),
    globalLimits?: GlobalQuotaLimits,
    now = Date.now(),
  ): { account: QuotaAccount; reservation: QuotaReservation } | null {
    const hasGlobalLimit = Boolean(globalLimits?.rpm || globalLimits?.rpd);
    const globalState = hasGlobalLimit ? stateFor(this.snapshot, '__global__', '__all__', now) : undefined;
    if (globalState && ((globalLimits?.rpm && globalState.requests.length >= globalLimits.rpm) || (globalLimits?.rpd && globalState.rpd >= globalLimits.rpd))) return null;
    const candidates = accounts
      .filter((account) => account.status !== 'disabled' && account.status !== 'invalid' && !excluded.has(account.id))
      .map((account) => ({ account, state: stateFor(this.snapshot, account.id, model, now) }))
      .filter(({ state }) => !state.invalid && state.cooldownUntil === null && state.circuitOpenUntil === null)
      .filter(({ account, state }) => {
        const limits = account.limits;
        return (
          (!limits?.rpm || state.requests.length < limits.rpm) &&
          (!limits?.rpd || state.rpd < limits.rpd) &&
          (!limits?.tpm || state.tokens.reduce((sum, entry) => sum + entry.count, 0) + estimatedTokens <= limits.tpm) &&
          (state.remoteRemainingRequests === undefined || state.remoteRemainingRequests > 0) &&
          (state.remoteRemainingTokens === undefined || state.remoteRemainingTokens >= estimatedTokens)
        );
      })
      .sort((left, right) => availableMargin(right.state, right.account.limits) - availableMargin(left.state, left.account.limits));

    const candidate = candidates[0];
    if (!candidate) return null;
    candidate.state.requests.push(now);
    candidate.state.tokens.push({ at: now, count: estimatedTokens });
    candidate.state.rpd += 1;
    if (globalState) {
      globalState.requests.push(now);
      globalState.rpd += 1;
    }
    return {
      account: candidate.account,
      reservation: { accountId: candidate.account.id, model, reservedTokens: estimatedTokens, reservedAt: now },
    };
  }

  markSuccess(reservation: QuotaReservation) {
    const state = this.snapshot[key(reservation.accountId, reservation.model)];
    if (!state) return;
    state.failures = 0;
    state.circuitOpenUntil = null;
  }

  markRateLimited(reservation: QuotaReservation, cooldownMs: number) {
    const state = this.snapshot[key(reservation.accountId, reservation.model)];
    if (!state) return;
    state.cooldownUntil = Math.max(state.cooldownUntil ?? 0, Date.now() + cooldownMs);
  }

  markFailure(reservation: QuotaReservation, now = Date.now()) {
    const state = this.snapshot[key(reservation.accountId, reservation.model)];
    if (!state) return;
    state.failures += 1;
    if (state.failures >= 2) {
      const exponent = Math.min(state.failures - 2, 5);
      const backoff = Math.min(60_000, 1_000 * 2 ** exponent);
      const jitter = Math.floor(Math.random() * 250);
      state.circuitOpenUntil = now + backoff + jitter;
    }
  }

  markInvalid(reservation: QuotaReservation) {
    const state = this.snapshot[key(reservation.accountId, reservation.model)];
    if (state) state.invalid = true;
  }

  recalibrate(reservation: QuotaReservation, hints: QuotaHints, now = Date.now()) {
    const state = this.snapshot[key(reservation.accountId, reservation.model)];
    if (!state) return;
    const requestResetAt = hints.resetRequestsSeconds === undefined
      ? undefined
      : now + Math.max(0, hints.resetRequestsSeconds) * 1_000;
    const tokenResetAt = hints.resetTokensSeconds === undefined
      ? undefined
      : now + Math.max(0, hints.resetTokensSeconds) * 1_000;
    if (hints.remainingRequests !== undefined) state.remoteRemainingRequests = hints.remainingRequests;
    if (hints.remainingTokens !== undefined) state.remoteRemainingTokens = hints.remainingTokens;
    if (requestResetAt !== undefined) state.remoteRequestsResetAt = requestResetAt;
    if (tokenResetAt !== undefined) state.remoteTokensResetAt = tokenResetAt;

    const resetAt = [
      hints.remainingRequests === 0 ? requestResetAt : undefined,
      hints.remainingTokens === 0 ? tokenResetAt : undefined,
    ].filter((value): value is number => value !== undefined);
    if (resetAt.length > 0) state.cooldownUntil = Math.max(state.cooldownUntil ?? 0, ...resetAt);
  }

  status(accounts: QuotaAccount[], model: string, now = Date.now()): QuotaStatus[] {
    return accounts.map((account) => {
      const state = stateFor(this.snapshot, account.id, model, now);
      return {
        accountId: account.id,
        model,
        rpmUsed: state.requests.length,
        rpdUsed: state.rpd,
        tpmUsed: state.tokens.reduce((sum, entry) => sum + entry.count, 0),
        cooldownUntil: state.cooldownUntil,
        circuit: state.circuitOpenUntil === null ? 'closed' : 'open',
        invalid: state.invalid,
      };
    });
  }

  toJSON(): QuotaSnapshot {
    return structuredClone(this.snapshot);
  }
}
