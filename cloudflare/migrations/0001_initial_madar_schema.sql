-- Madar (مدار) Cloudflare D1 Initial Unified Schema Migration
-- Migrates all tables from pairing.sqlite, control_sync.sqlite, and key_vault.sqlite
-- plus Cloudflare-native R2 artifact indexing and stateless alert/message queues.

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS d1_schema_version (
  version INTEGER PRIMARY KEY,
  description TEXT NOT NULL,
  applied_at_ms INTEGER NOT NULL
);

INSERT OR IGNORE INTO d1_schema_version (version, description, applied_at_ms)
VALUES (1, 'initial_madar_d1_unified_schema', 0);

-- 1. Pairing & Device Sessions (from serverPairingStore.ts)
CREATE TABLE IF NOT EXISTS pairing_requests (
  id TEXT PRIMARY KEY,
  code_hash TEXT NOT NULL UNIQUE,
  code_hint TEXT NOT NULL,
  account_label TEXT NOT NULL,
  expected_device_name TEXT NOT NULL,
  created_at_ms INTEGER NOT NULL,
  expires_at_ms INTEGER NOT NULL,
  consumed_at_ms INTEGER,
  consumed_device_id TEXT,
  revoked_at_ms INTEGER
);

CREATE TABLE IF NOT EXISTS device_sessions (
  session_id TEXT PRIMARY KEY,
  device_id TEXT NOT NULL,
  device_name TEXT NOT NULL,
  app_version TEXT NOT NULL,
  account_label TEXT NOT NULL,
  access_token_hash TEXT NOT NULL,
  refresh_token_hash TEXT NOT NULL,
  previous_refresh_hash TEXT,
  access_expires_at_ms INTEGER NOT NULL,
  refresh_expires_at_ms INTEGER NOT NULL,
  created_at_ms INTEGER NOT NULL,
  last_seen_at_ms INTEGER NOT NULL,
  revoked_at_ms INTEGER,
  revoked_reason TEXT
);

CREATE INDEX IF NOT EXISTS idx_device_sessions_device_id
  ON device_sessions(device_id);
CREATE INDEX IF NOT EXISTS idx_device_sessions_access_hash
  ON device_sessions(access_token_hash);
CREATE INDEX IF NOT EXISTS idx_device_sessions_refresh_hash
  ON device_sessions(refresh_token_hash);

-- 2. Android Control Sync, Security Audits, Chat & Remote Commands (from serverControlSync.ts)
CREATE TABLE IF NOT EXISTS android_control_logs (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL,
  device_id TEXT NOT NULL,
  operation_id TEXT NOT NULL,
  operation_type TEXT NOT NULL,
  decision TEXT NOT NULL,
  execution_status TEXT NOT NULL,
  fingerprint_prefix TEXT NOT NULL,
  summary_arabic TEXT NOT NULL,
  decided_at_ms INTEGER NOT NULL,
  synced_at_ms INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_control_logs_device_time
  ON android_control_logs(device_id, synced_at_ms DESC);

CREATE TABLE IF NOT EXISTS android_security_reports (
  report_id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL,
  device_id TEXT NOT NULL,
  device_name TEXT NOT NULL,
  android_version TEXT NOT NULL,
  api_level INTEGER NOT NULL,
  security_patch_level TEXT NOT NULL,
  overall_status TEXT NOT NULL,
  checked_at_ms INTEGER NOT NULL,
  received_at_ms INTEGER NOT NULL,
  user_consent_granted INTEGER NOT NULL,
  checks_json TEXT NOT NULL,
  unverifiable_json TEXT NOT NULL,
  recommendations_json TEXT NOT NULL,
  server_summary_arabic TEXT NOT NULL,
  server_recommendations_json TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_security_reports_device_time
  ON android_security_reports(device_id, received_at_ms DESC);

CREATE TABLE IF NOT EXISTS workspace_chat_messages (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL,
  device_id TEXT NOT NULL,
  role TEXT NOT NULL,
  provider TEXT NOT NULL,
  content TEXT NOT NULL,
  status TEXT NOT NULL,
  steps_json TEXT NOT NULL,
  error_message TEXT,
  proposed_command_text TEXT,
  created_at_ms INTEGER NOT NULL,
  updated_at_ms INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_workspace_chat_device_time
  ON workspace_chat_messages(device_id, created_at_ms DESC);

CREATE TABLE IF NOT EXISTS workspace_synced_state (
  id TEXT PRIMARY KEY,
  phone_number TEXT NOT NULL,
  rules_summary TEXT NOT NULL,
  agents_json TEXT NOT NULL,
  tasks_json TEXT NOT NULL,
  scheduled_tasks_json TEXT NOT NULL,
  memory_json TEXT NOT NULL,
  updated_at_ms INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS device_live_status (
  device_id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL,
  ws_connected INTEGER NOT NULL,
  kill_switch_active INTEGER NOT NULL,
  pending_approval_count INTEGER NOT NULL,
  pending_approval_summary TEXT NOT NULL,
  last_ws_event_ms INTEGER NOT NULL,
  updated_at_ms INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS remote_device_commands (
  command_id TEXT PRIMARY KEY,
  idempotency_key TEXT UNIQUE,
  target_device_id TEXT NOT NULL,
  source TEXT NOT NULL,
  command_text TEXT NOT NULL,
  status TEXT NOT NULL,
  result_summary TEXT NOT NULL,
  created_at_ms INTEGER NOT NULL,
  updated_at_ms INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_remote_commands_device_time
  ON remote_device_commands(target_device_id, created_at_ms DESC);

-- 3. Encrypted Multi-Provider AI Key Vault (from serverKeyVaultStore.ts)
CREATE TABLE IF NOT EXISTS provider_keys (
  id TEXT PRIMARY KEY,
  provider TEXT NOT NULL CHECK (provider IN ('gemini', 'groq', 'elevenlabs')),
  label TEXT NOT NULL,
  masked_hint TEXT NOT NULL,
  key_hmac TEXT NOT NULL,
  encrypted_payload TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('active', 'verifying', 'rate_limited', 'quota_exceeded', 'invalid', 'paused', 'error')),
  enabled INTEGER NOT NULL DEFAULT 1,
  source TEXT NOT NULL CHECK (source IN ('vault', 'env_seed')),
  usage_count INTEGER NOT NULL DEFAULT 0,
  rotation_cursor INTEGER NOT NULL DEFAULT 0,
  cooldown_until_ms INTEGER,
  last_verified_at_ms INTEGER,
  last_used_at_ms INTEGER,
  last_http_status INTEGER,
  last_error TEXT,
  created_at_ms INTEGER NOT NULL,
  updated_at_ms INTEGER NOT NULL,
  UNIQUE(provider, key_hmac)
);

CREATE INDEX IF NOT EXISTS idx_provider_keys_lookup
  ON provider_keys(provider, enabled, status, rotation_cursor, created_at_ms);

CREATE TABLE IF NOT EXISTS provider_key_events (
  id TEXT PRIMARY KEY,
  provider TEXT NOT NULL,
  key_id TEXT,
  masked_hint TEXT NOT NULL,
  event_type TEXT NOT NULL,
  http_status INTEGER,
  message TEXT NOT NULL,
  created_at_ms INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_provider_events_provider_time
  ON provider_key_events(provider, created_at_ms DESC);

CREATE TABLE IF NOT EXISTS suppressed_env_keys (
  provider TEXT NOT NULL,
  key_hmac TEXT NOT NULL,
  suppressed_at_ms INTEGER NOT NULL,
  PRIMARY KEY (provider, key_hmac)
);

CREATE TABLE IF NOT EXISTS admin_auth_credentials (
  id TEXT PRIMARY KEY,
  passcode_hash TEXT NOT NULL,
  created_at_ms INTEGER NOT NULL,
  updated_at_ms INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS admin_sessions (
  token_hash TEXT PRIMARY KEY,
  created_at_ms INTEGER NOT NULL,
  expires_at_ms INTEGER NOT NULL,
  revoked_at_ms INTEGER
);

CREATE TABLE IF NOT EXISTS provider_rotation_state (
  provider TEXT PRIMARY KEY,
  next_sequence INTEGER NOT NULL DEFAULT 0,
  total_rotations INTEGER NOT NULL DEFAULT 0,
  active_key_id TEXT,
  updated_at_ms INTEGER NOT NULL
);

-- 4. Cloudflare R2 Artifact Index (Private-by-default metadata & access verification)
CREATE TABLE IF NOT EXISTS r2_artifacts (
  slug TEXT PRIMARY KEY,
  r2_key TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  kind TEXT NOT NULL,
  content_type TEXT NOT NULL,
  byte_size INTEGER NOT NULL,
  visibility TEXT NOT NULL DEFAULT 'private',
  owner_device_id TEXT,
  access_token_hash TEXT,
  created_at_ms INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_r2_artifacts_created
  ON r2_artifacts(created_at_ms DESC);

-- 5. Stateless Persistence for Previously In-Memory Server State
CREATE TABLE IF NOT EXISTS background_pending_alerts (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  source TEXT NOT NULL,
  urgent INTEGER NOT NULL DEFAULT 0,
  task_id TEXT,
  command_text TEXT,
  created_at_iso TEXT NOT NULL,
  created_at_ms INTEGER NOT NULL,
  consumed INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_pending_alerts_active
  ON background_pending_alerts(consumed, created_at_ms DESC);

CREATE TABLE IF NOT EXISTS incoming_whatsapp_messages (
  id TEXT PRIMARY KEY,
  sender TEXT NOT NULL,
  text TEXT NOT NULL,
  intent TEXT NOT NULL,
  understood_summary TEXT NOT NULL,
  agent_reply_text TEXT NOT NULL,
  target_url TEXT,
  search_query TEXT,
  timestamp_label TEXT NOT NULL,
  created_at_ms INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS secretary_call_logs (
  id TEXT PRIMARY KEY,
  caller_number TEXT NOT NULL,
  caller_name TEXT NOT NULL,
  scenario TEXT NOT NULL,
  caller_message TEXT NOT NULL,
  secretary_reply_text TEXT NOT NULL,
  voice_engine_used TEXT NOT NULL,
  whatsapp_sent_to_commander INTEGER NOT NULL DEFAULT 0,
  timestamp_label TEXT NOT NULL,
  created_at_ms INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS android_device_telemetry (
  id TEXT PRIMARY KEY,
  device_name TEXT NOT NULL,
  local_ip TEXT NOT NULL,
  wifi_ssid TEXT NOT NULL,
  gateway_ip TEXT NOT NULL,
  registered_email_count INTEGER NOT NULL DEFAULT 0,
  authorized_by_owner INTEGER NOT NULL DEFAULT 1,
  reported_at_label TEXT NOT NULL,
  updated_at_ms INTEGER NOT NULL
);
