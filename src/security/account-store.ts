import { decryptSecret, encryptSecret } from './crypto';
import type { D1DatabaseLike } from './d1';
import type { AccountLimits, AccountStatus, ProviderAccount } from '../routing/types';

export type AccountSummary = {
  id: string;
  provider: string;
  email?: string;
  baseUrl: string;
  status: AccountStatus;
  limits?: AccountLimits;
  keyUpdatedAt: number;
  createdAt: number;
};

type AccountRow = {
  id: string;
  provider: string;
  email: string;
  base_url: string;
  key_ciphertext: string;
  key_nonce: string;
  key_updated_at: number;
  status: AccountStatus;
  rpm_limit: number | null;
  rpd_limit: number | null;
  tpm_limit: number | null;
  created_at: number;
};

function limitsFromRow(row: AccountRow): AccountLimits | undefined {
  const limits = {
    rpm: row.rpm_limit ?? undefined,
    rpd: row.rpd_limit ?? undefined,
    tpm: row.tpm_limit ?? undefined,
  };
  return Object.values(limits).some((value) => value !== undefined) ? limits : undefined;
}

function summary(row: AccountRow): AccountSummary {
  return {
    id: row.id,
    provider: row.provider,
    email: row.email,
    baseUrl: row.base_url,
    status: row.status,
    limits: limitsFromRow(row),
    keyUpdatedAt: row.key_updated_at,
    createdAt: row.created_at,
  };
}

function bindLimits(limits: AccountLimits | undefined) {
  return [limits?.rpm ?? null, limits?.rpd ?? null, limits?.tpm ?? null];
}

export class D1AccountStore {
  constructor(private readonly db: D1DatabaseLike, private readonly masterKey: string) {}

  async list(): Promise<AccountSummary[]> {
    const result = await this.db.prepare(
      'SELECT id, provider, email, base_url, key_updated_at, status, rpm_limit, rpd_limit, tpm_limit, created_at FROM accounts ORDER BY created_at ASC',
    ).all<AccountRow>();
    return result.results.map(summary);
  }

  async create(input: Pick<ProviderAccount, 'id' | 'provider' | 'email' | 'baseUrl' | 'apiKey' | 'limits'>): Promise<AccountSummary> {
    const now = Date.now();
    const encrypted = await encryptSecret(input.apiKey, this.masterKey);
    await this.db.prepare(
      `INSERT INTO accounts
        (id, provider, email, base_url, key_ciphertext, key_nonce, key_updated_at, status, rpm_limit, rpd_limit, tpm_limit, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, ?)`,
    ).bind(
      input.id,
      input.provider,
      input.email ?? input.id,
      input.baseUrl,
      encrypted.ciphertext,
      encrypted.nonce,
      now,
      ...bindLimits(input.limits),
      now,
    ).run();
    const created = await this.db.prepare('SELECT * FROM accounts WHERE id = ?').bind(input.id).first<AccountRow>();
    if (!created) throw new Error('Account was not found after creation');
    return summary(created);
  }

  async getProviderAccount(id: string): Promise<ProviderAccount | null> {
    const row = await this.db.prepare('SELECT * FROM accounts WHERE id = ?').bind(id).first<AccountRow>();
    if (!row) return null;
    const apiKey = await decryptSecret({ ciphertext: row.key_ciphertext, nonce: row.key_nonce }, this.masterKey);
    return {
      id: row.id,
      provider: row.provider,
      email: row.email,
      baseUrl: row.base_url,
      apiKey,
      status: row.status,
      limits: limitsFromRow(row),
    };
  }

  async listProviderAccounts(): Promise<ProviderAccount[]> {
    const result = await this.db.prepare(
      "SELECT * FROM accounts WHERE status = 'active' ORDER BY created_at ASC",
    ).all<AccountRow>();
    return Promise.all(result.results.map(async (row) => ({
      id: row.id,
      provider: row.provider,
      email: row.email,
      baseUrl: row.base_url,
      apiKey: await decryptSecret({ ciphertext: row.key_ciphertext, nonce: row.key_nonce }, this.masterKey),
      status: row.status,
      limits: limitsFromRow(row),
    })));
  }

  async replaceKey(id: string, apiKey: string): Promise<AccountSummary | null> {
    const encrypted = await encryptSecret(apiKey, this.masterKey);
    const now = Date.now();
    await this.db.prepare(
      'UPDATE accounts SET key_ciphertext = ?, key_nonce = ?, key_updated_at = ? WHERE id = ?',
    ).bind(encrypted.ciphertext, encrypted.nonce, now, id).run();
    const row = await this.db.prepare('SELECT * FROM accounts WHERE id = ?').bind(id).first<AccountRow>();
    return row ? summary(row) : null;
  }

  async setStatus(id: string, status: AccountStatus): Promise<AccountSummary | null> {
    await this.db.prepare('UPDATE accounts SET status = ? WHERE id = ?').bind(status, id).run();
    const row = await this.db.prepare('SELECT * FROM accounts WHERE id = ?').bind(id).first<AccountRow>();
    return row ? summary(row) : null;
  }

  async remove(id: string): Promise<void> {
    await this.db.prepare('DELETE FROM accounts WHERE id = ?').bind(id).run();
  }
}
