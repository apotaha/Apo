-- MADAR Telegram Bot & Mini App Edge Schema (D1)
-- Never stores plaintext Bot Tokens or Webhook Secrets (AES-256-GCM only)

CREATE TABLE IF NOT EXISTS tg_bots (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  username TEXT NOT NULL DEFAULT '',
  template_id TEXT NOT NULL DEFAULT 'order_management',
  runtime_mode TEXT NOT NULL DEFAULT 'webhook',
  execution_env TEXT NOT NULL DEFAULT 'cloudflare_worker',
  status TEXT NOT NULL DEFAULT 'draft',
  webhook_enabled INTEGER NOT NULL DEFAULT 0,
  webhook_secret_ciphertext TEXT NOT NULL DEFAULT '',
  token_ciphertext TEXT NOT NULL DEFAULT '',
  token_masked_hint TEXT NOT NULL DEFAULT 'غير مضبوط',
  token_status TEXT NOT NULL DEFAULT 'missing',
  ai_config_json TEXT NOT NULL DEFAULT '{}',
  security_policy_json TEXT NOT NULL DEFAULT '{}',
  message_count INTEGER NOT NULL DEFAULT 0,
  error_count INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  created_at_ms INTEGER NOT NULL,
  updated_at_ms INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS tg_mini_apps (
  id TEXT PRIMARY KEY,
  bot_id TEXT NOT NULL,
  name TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'orders',
  slug TEXT NOT NULL,
  public_url TEXT NOT NULL DEFAULT '',
  is_published INTEGER NOT NULL DEFAULT 0,
  session_ttl_sec INTEGER NOT NULL DEFAULT 300,
  created_at_ms INTEGER NOT NULL,
  updated_at_ms INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS tg_mini_app_sessions (
  token_hash TEXT PRIMARY KEY,
  mini_app_id TEXT NOT NULL,
  bot_id TEXT NOT NULL,
  telegram_user_id TEXT NOT NULL,
  telegram_username TEXT NOT NULL DEFAULT '',
  role TEXT NOT NULL DEFAULT 'customer',
  auth_date INTEGER NOT NULL,
  replay_key TEXT UNIQUE NOT NULL,
  expires_at_ms INTEGER NOT NULL,
  created_at_ms INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS tg_updates_log (
  id TEXT PRIMARY KEY,
  bot_id TEXT NOT NULL,
  update_id INTEGER NOT NULL,
  chat_id TEXT NOT NULL,
  sender_id TEXT NOT NULL DEFAULT '',
  update_type TEXT NOT NULL DEFAULT 'message',
  summary_text TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'processed',
  created_at_ms INTEGER NOT NULL,
  UNIQUE(bot_id, update_id)
);

CREATE TABLE IF NOT EXISTS tg_user_memory (
  bot_id TEXT NOT NULL,
  chat_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  messages_json TEXT NOT NULL DEFAULT '[]',
  updated_at_ms INTEGER NOT NULL,
  PRIMARY KEY (bot_id, chat_id, user_id)
);

INSERT OR IGNORE INTO d1_schema_version (version, description, applied_at_ms)
VALUES (3, 'MADAR Telegram Development & Bot Factory Edge Tables', 1735689602000);
