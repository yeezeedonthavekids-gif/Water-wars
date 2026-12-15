CREATE TABLE users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL,
  plan TEXT NOT NULL DEFAULT 'free',
  plan_status TEXT NOT NULL DEFAULT 'active',
  stripe_customer_id TEXT,
  stripe_subscription_id TEXT,
  brand_name TEXT,
  alert_webhook TEXT,
  alerts_enabled INTEGER NOT NULL DEFAULT 1,
  monthly_report INTEGER NOT NULL DEFAULT 1,
  ref_code TEXT NOT NULL UNIQUE,
  referred_by INTEGER,
  bonus_sites INTEGER NOT NULL DEFAULT 0,
  last_login_at INTEGER,
  last_report_month TEXT
);

CREATE TABLE login_tokens (
  token_hash TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  used INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);

CREATE TABLE sites (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  host TEXT NOT NULL,
  label TEXT,
  created_at INTEGER NOT NULL,
  next_check_at INTEGER NOT NULL DEFAULT 0,
  last_checked_at INTEGER,
  status TEXT NOT NULL DEFAULT 'pending',
  report_token TEXT NOT NULL UNIQUE,
  paused INTEGER NOT NULL DEFAULT 0,
  fail_streak INTEGER NOT NULL DEFAULT 0,
  UNIQUE(user_id, host)
);
CREATE INDEX sites_due ON sites(paused, next_check_at);

-- Latest result per check type per site (state used for change detection).
CREATE TABLE check_state (
  site_id INTEGER NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  level TEXT NOT NULL,          -- ok | warn | critical | unknown
  summary TEXT NOT NULL,
  data TEXT NOT NULL,           -- JSON
  baseline TEXT,                -- JSON fingerprint for change detection
  confirmations INTEGER NOT NULL DEFAULT 0,
  alerted_key TEXT,             -- last alert sent, to avoid duplicates
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (site_id, kind)
);

CREATE TABLE events (            -- per-site history shown in reports
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  site_id INTEGER NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
  at INTEGER NOT NULL,
  kind TEXT NOT NULL,
  level TEXT NOT NULL,
  message TEXT NOT NULL
);
CREATE INDEX events_site ON events(site_id, at);

CREATE TABLE outbox (            -- emails/webhooks with automatic retries
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  channel TEXT NOT NULL,         -- email | webhook
  target TEXT NOT NULL,
  subject TEXT,
  body TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  next_attempt_at INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',  -- pending | sent | failed
  last_error TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX outbox_due ON outbox(status, next_attempt_at);

CREATE TABLE analytics (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at INTEGER NOT NULL,
  name TEXT NOT NULL,            -- pageview | free_check | signup | checkout_start | subscribed | canceled ...
  path TEXT,
  ref TEXT,
  user_id INTEGER,
  value_cents INTEGER
);
CREATE INDEX analytics_name ON analytics(name, at);

CREATE TABLE ledger (            -- revenue (from Stripe webhooks) and expenses (entered by owner)
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at INTEGER NOT NULL,
  kind TEXT NOT NULL,            -- revenue | refund | expense
  amount_cents INTEGER NOT NULL,
  description TEXT NOT NULL,
  external_id TEXT UNIQUE
);

CREATE TABLE support_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at INTEGER NOT NULL,
  email TEXT NOT NULL,
  message TEXT NOT NULL,
  auto_answer TEXT,
  user_id INTEGER
);

CREATE TABLE rate_limits (
  key TEXT PRIMARY KEY,
  count INTEGER NOT NULL,
  window_start INTEGER NOT NULL
);

CREATE TABLE system_health (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
