import { sha256, verifySha256 } from './crypto';
import type { D1DatabaseLike } from './d1';

type AccessTokenRow = {
  token_hash: string;
  previous_token_hash: string | null;
  grace_until: number | null;
};

export class D1AccessTokenStore {
  constructor(private readonly db: D1DatabaseLike) {}

  async isConfigured() {
    const row = await this.db.prepare('SELECT token_hash FROM access_token WHERE singleton = 1').first<Pick<AccessTokenRow, 'token_hash'>>();
    return Boolean(row?.token_hash);
  }

  async rotate(token: string, graceSeconds = 0): Promise<{ createdAt: number; graceUntil: number | null }> {
    if (!token) throw new Error('Access token cannot be empty');
    const now = Date.now();
    const hash = await sha256(token);
    const current = await this.db.prepare(
      'SELECT token_hash FROM access_token WHERE singleton = 1',
    ).first<Pick<AccessTokenRow, 'token_hash'>>();
    const graceUntil = current && graceSeconds > 0 ? now + graceSeconds * 1_000 : null;
    if (current) {
      await this.db.prepare(
        'UPDATE access_token SET token_hash = ?, created_at = ?, previous_token_hash = ?, grace_until = ? WHERE singleton = 1',
      ).bind(hash, now, graceUntil ? current.token_hash : null, graceUntil).run();
    } else {
      await this.db.prepare(
        'INSERT INTO access_token (singleton, token_hash, created_at, previous_token_hash, grace_until) VALUES (1, ?, ?, NULL, NULL)',
      ).bind(hash, now).run();
    }
    return { createdAt: now, graceUntil };
  }

  async verify(token: string, now = Date.now()): Promise<boolean> {
    if (!token) return false;
    const row = await this.db.prepare(
      'SELECT token_hash, previous_token_hash, grace_until FROM access_token WHERE singleton = 1',
    ).first<AccessTokenRow>();
    if (!row) return false;
    if (await verifySha256(token, row.token_hash)) return true;
    return Boolean(
      row.previous_token_hash &&
      row.grace_until !== null &&
      now <= row.grace_until &&
      await verifySha256(token, row.previous_token_hash),
    );
  }
}
