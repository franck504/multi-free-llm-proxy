import type { D1DatabaseLike } from './d1';

export type SettingValue = string | number | boolean | null | SettingValue[] | { [key: string]: SettingValue };

type SettingRow = { key: string; value_json: string; updated_at: number };

export class D1SettingsStore {
  constructor(private readonly db: D1DatabaseLike) {}

  async list(): Promise<Record<string, SettingValue>> {
    const result = await this.db.prepare('SELECT key, value_json, updated_at FROM settings ORDER BY key ASC').all<SettingRow>();
    const settings: Record<string, SettingValue> = {};
    for (const row of result.results) {
      try {
        settings[row.key] = JSON.parse(row.value_json) as SettingValue;
      } catch {
        // Ignore malformed legacy values rather than returning raw database data.
      }
    }
    return settings;
  }

  async put(key: string, value: SettingValue) {
    await this.db.prepare(
      'INSERT INTO settings (key, value_json, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at',
    ).bind(key, JSON.stringify(value), Date.now()).run();
  }
}
