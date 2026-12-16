-- Groq operational controls: no prompt or form text is stored here.
CREATE TABLE IF NOT EXISTS assist_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  feature TEXT NOT NULL,
  user_id TEXT REFERENCES users(id),
  request_id TEXT,
  latency_ms INTEGER NOT NULL,
  outcome TEXT NOT NULL,
  failure_class TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS assist_usage (
  day TEXT NOT NULL,
  feature TEXT NOT NULL,
  requests INTEGER NOT NULL DEFAULT 0,
  provider_requests INTEGER NOT NULL DEFAULT 0,
  input_chars INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, feature)
);

CREATE TABLE IF NOT EXISTS assist_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

INSERT OR IGNORE INTO assist_settings (key, value) VALUES ('kill_switch', '0');
