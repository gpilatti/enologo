-- Esquema D1 do Enólogo. Aplicar com:
--   npx wrangler d1 execute enologo --remote --file=schema.sql

CREATE TABLE IF NOT EXISTS analyses (
  id                 TEXT PRIMARY KEY,      -- gerado no cliente por análise
  device             TEXT NOT NULL,         -- ID anónimo do dispositivo
  month              TEXT NOT NULL,         -- YYYY-MM, para quotas e orçamento
  created_at         TEXT NOT NULL,
  requests           INTEGER NOT NULL DEFAULT 0,
  status             TEXT,                  -- started | completed | pause_turn | refusal | upstream_error | stream_error
  stop_reason        TEXT,
  model              TEXT,
  lang               TEXT,
  ip_hash            TEXT,                  -- SHA-256 truncado com salt, só para limite diário
  app_version        TEXT,
  input_tokens       INTEGER NOT NULL DEFAULT 0,
  output_tokens      INTEGER NOT NULL DEFAULT 0,
  cache_read_tokens  INTEGER NOT NULL DEFAULT 0,
  cache_write_tokens INTEGER NOT NULL DEFAULT 0,
  searches           INTEGER NOT NULL DEFAULT 0,
  cost_usd           REAL NOT NULL DEFAULT 0,
  reviews            INTEGER NOT NULL DEFAULT 0, -- revisões do enólogo-chefe (máx. 2)
  deepened           INTEGER NOT NULL DEFAULT 0  -- 1 se houve ronda de aprofundamento
);
CREATE INDEX IF NOT EXISTS idx_analyses_device_month ON analyses (device, month);
CREATE INDEX IF NOT EXISTS idx_analyses_month ON analyses (month);
CREATE INDEX IF NOT EXISTS idx_analyses_ip ON analyses (ip_hash, created_at);

CREATE TABLE IF NOT EXISTS events (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  ts          TEXT NOT NULL,                -- hora no dispositivo
  received_at TEXT NOT NULL,
  device      TEXT NOT NULL,
  name        TEXT NOT NULL,
  props       TEXT,                         -- JSON
  app_version TEXT
);
CREATE INDEX IF NOT EXISTS idx_events_name_ts ON events (name, ts);
CREATE INDEX IF NOT EXISTS idx_events_device ON events (device);
