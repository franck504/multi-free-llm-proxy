PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS accounts (
  id TEXT PRIMARY KEY NOT NULL,
  provider TEXT NOT NULL,
  email TEXT NOT NULL,
  base_url TEXT NOT NULL,
  key_ciphertext TEXT NOT NULL,
  key_nonce TEXT NOT NULL,
  key_updated_at INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled', 'invalid')),
  rpm_limit INTEGER CHECK (rpm_limit IS NULL OR rpm_limit > 0),
  rpd_limit INTEGER CHECK (rpd_limit IS NULL OR rpd_limit > 0),
  tpm_limit INTEGER CHECK (tpm_limit IS NULL OR tpm_limit > 0),
  created_at INTEGER NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS accounts_provider_email_unique ON accounts(provider, email);

CREATE TABLE IF NOT EXISTS access_token (
  singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
  token_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  previous_token_hash TEXT,
  grace_until INTEGER
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY NOT NULL,
  value_json TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS models (
  provider TEXT NOT NULL,
  model_id TEXT NOT NULL,
  capabilities_json TEXT NOT NULL,
  context_window INTEGER,
  max_output_tokens INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (provider, model_id)
);

CREATE TABLE IF NOT EXISTS routes (
  alias TEXT PRIMARY KEY NOT NULL,
  chain_json TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS usage_hourly (
  hour_start INTEGER NOT NULL,
  account_id TEXT NOT NULL,
  model_id TEXT NOT NULL,
  requests INTEGER NOT NULL DEFAULT 0,
  input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  errors INTEGER NOT NULL DEFAULT 0,
  failovers INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (hour_start, account_id, model_id)
);

CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  occurred_at INTEGER NOT NULL,
  account_id TEXT,
  type TEXT NOT NULL,
  detail_json TEXT
);

CREATE INDEX IF NOT EXISTS events_occurred_at_idx ON events(occurred_at);
CREATE INDEX IF NOT EXISTS events_account_id_idx ON events(account_id);
CREATE INDEX IF NOT EXISTS usage_hourly_account_hour_idx ON usage_hourly(account_id, hour_start);
