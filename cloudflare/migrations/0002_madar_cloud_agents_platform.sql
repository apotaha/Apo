-- Madar (مدار) Cloudflare D1 Migration 0002
-- Adds Cloudflare & Agents Platform tables + expands provider_keys CHECK constraint for 'cloudflare_ai'

-- 1. Safely rebuild provider_keys to allow 'cloudflare_ai' without dropping existing encrypted keys
CREATE TABLE IF NOT EXISTS provider_keys_v2 (
  id TEXT PRIMARY KEY,
  provider TEXT NOT NULL CHECK (provider IN ('gemini', 'groq', 'elevenlabs', 'cloudflare_ai')),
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

INSERT OR IGNORE INTO provider_keys_v2
SELECT id, provider, label, masked_hint, key_hmac, encrypted_payload, status, enabled, source,
       usage_count, rotation_cursor, cooldown_until_ms, last_verified_at_ms, last_used_at_ms,
       last_http_status, last_error, created_at_ms, updated_at_ms
FROM provider_keys;

DROP TABLE IF EXISTS provider_keys;
ALTER TABLE provider_keys_v2 RENAME TO provider_keys;

CREATE INDEX IF NOT EXISTS idx_provider_keys_lookup
  ON provider_keys(provider, enabled, status, rotation_cursor, created_at_ms);

-- 2. Unified Cloud & Local Agents Registry
CREATE TABLE IF NOT EXISTS managed_agents (
  id TEXT PRIMARY KEY,
  code_name TEXT NOT NULL,
  name TEXT NOT NULL,
  runtime_kind TEXT NOT NULL CHECK (runtime_kind IN ('cloudflare_agent', 'openclaw_agent', 'gemini_agent', 'groq_agent', 'internal_agent')),
  status TEXT NOT NULL CHECK (status IN ('offline', 'starting', 'running', 'idle', 'busy', 'waiting_approval', 'paused', 'stopping', 'error')),
  execution_target TEXT NOT NULL CHECK (execution_target IN ('cloudflare_worker', 'durable_object', 'linux_server', 'android_device')),
  provider TEXT NOT NULL,
  model_name TEXT NOT NULL,
  specialty TEXT NOT NULL,
  allowed_tools_json TEXT NOT NULL,
  permissions_json TEXT NOT NULL,
  usage_limits_json TEXT NOT NULL,
  timeout_ms INTEGER NOT NULL DEFAULT 30000,
  max_retries INTEGER NOT NULL DEFAULT 2,
  retry_policy_json TEXT NOT NULL,
  memory_settings_json TEXT NOT NULL,
  schedule_cron TEXT,
  schedule_enabled INTEGER NOT NULL DEFAULT 0,
  requires_android_approval INTEGER NOT NULL DEFAULT 1,
  config_version INTEGER NOT NULL DEFAULT 1,
  total_runs INTEGER NOT NULL DEFAULT 0,
  total_tokens INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  last_heartbeat_ms INTEGER,
  created_at_ms INTEGER NOT NULL,
  updated_at_ms INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_managed_agents_runtime_status
  ON managed_agents(runtime_kind, status, updated_at_ms DESC);

-- 3. Agent Configuration Snapshots (Versioning & Rollback)
CREATE TABLE IF NOT EXISTS agent_config_snapshots (
  id TEXT PRIMARY KEY,
  agent_id TEXT NOT NULL,
  version INTEGER NOT NULL,
  note TEXT NOT NULL,
  snapshot_json TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at_ms INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_agent_snapshots_agent
  ON agent_config_snapshots(agent_id, created_at_ms DESC);

-- 4. Agent Task Executions & Live Logs
CREATE TABLE IF NOT EXISTS agent_runs (
  id TEXT PRIMARY KEY,
  agent_id TEXT NOT NULL,
  task_title TEXT NOT NULL,
  input_payload_json TEXT NOT NULL,
  status TEXT NOT NULL,
  execution_target TEXT NOT NULL,
  provider_used TEXT NOT NULL,
  model_used TEXT NOT NULL,
  tokens_used INTEGER NOT NULL DEFAULT 0,
  duration_ms INTEGER NOT NULL DEFAULT 0,
  output_summary TEXT NOT NULL,
  error_message TEXT,
  stage_logs_json TEXT NOT NULL,
  started_at_ms INTEGER NOT NULL,
  finished_at_ms INTEGER
);

CREATE INDEX IF NOT EXISTS idx_agent_runs_agent_time
  ON agent_runs(agent_id, started_at_ms DESC);

-- 5. Cloudflare Queues Persistent Tracker & Dead-Letter State
CREATE TABLE IF NOT EXISTS queue_jobs (
  id TEXT PRIMARY KEY,
  idempotency_key TEXT NOT NULL UNIQUE,
  job_type TEXT NOT NULL,
  agent_id TEXT,
  payload_json TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('queued', 'processing', 'completed', 'retrying', 'dlq', 'cancelled')),
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 3,
  last_error TEXT,
  created_at_ms INTEGER NOT NULL,
  updated_at_ms INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_queue_jobs_status_time
  ON queue_jobs(status, updated_at_ms DESC);

-- 6. Cloudflare Workflows Execution State
CREATE TABLE IF NOT EXISTS workflow_runs (
  id TEXT PRIMARY KEY,
  workflow_name TEXT NOT NULL,
  agent_id TEXT,
  status TEXT NOT NULL CHECK (status IN ('queued', 'running', 'waiting_approval', 'completed', 'failed', 'cancelled')),
  current_step TEXT NOT NULL,
  steps_json TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  result_json TEXT,
  error_message TEXT,
  created_at_ms INTEGER NOT NULL,
  updated_at_ms INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_workflow_runs_time
  ON workflow_runs(updated_at_ms DESC);

-- 7. Semantic Memory Index (Vectorize + R2 Pointer with Strict Project/Agent Namespace Isolation)
CREATE TABLE IF NOT EXISTS semantic_memory_items (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  agent_id TEXT NOT NULL,
  namespace_key TEXT NOT NULL,
  title TEXT NOT NULL,
  content_preview TEXT NOT NULL,
  r2_object_key TEXT,
  tags_json TEXT NOT NULL,
  vector_indexed INTEGER NOT NULL DEFAULT 0,
  embedding_model TEXT NOT NULL,
  created_at_ms INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_semantic_memory_ns
  ON semantic_memory_items(namespace_key, created_at_ms DESC);

-- 8. Browser Rendering Sessions & Escalation Audit
CREATE TABLE IF NOT EXISTS browser_sessions (
  id TEXT PRIMARY KEY,
  target_url TEXT NOT NULL,
  domain TEXT NOT NULL,
  mode TEXT NOT NULL CHECK (mode IN ('extract_metadata', 'screenshot', 'dom_summary')),
  status TEXT NOT NULL CHECK (status IN ('completed', 'blocked_ssrf', 'blocked_allowlist', 'requires_approval', 'requires_linux', 'failed')),
  http_status INTEGER,
  page_title TEXT NOT NULL,
  summary TEXT NOT NULL,
  requires_linux INTEGER NOT NULL DEFAULT 0,
  artifact_r2_key TEXT,
  created_at_ms INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_browser_sessions_time
  ON browser_sessions(created_at_ms DESC);

-- 9. Registered Linux / OpenClaw Nodes
CREATE TABLE IF NOT EXISTS linux_nodes (
  node_id TEXT PRIMARY KEY,
  hostname TEXT NOT NULL,
  base_url TEXT NOT NULL,
  openclaw_status TEXT NOT NULL,
  capabilities_json TEXT NOT NULL,
  metrics_json TEXT NOT NULL,
  last_heartbeat_ms INTEGER NOT NULL,
  created_at_ms INTEGER NOT NULL
);

-- 10. Anti-Replay Nonces for Signed Linux/OpenClaw Requests
CREATE TABLE IF NOT EXISTS replay_nonces (
  nonce TEXT PRIMARY KEY,
  source TEXT NOT NULL,
  expires_at_ms INTEGER NOT NULL,
  created_at_ms INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_replay_nonces_exp
  ON replay_nonces(expires_at_ms);

-- 11. Security & Operations Audit Log
CREATE TABLE IF NOT EXISTS security_audit_events (
  id TEXT PRIMARY KEY,
  actor_role TEXT NOT NULL,
  actor_label TEXT NOT NULL,
  action TEXT NOT NULL,
  resource_type TEXT NOT NULL,
  resource_id TEXT NOT NULL,
  outcome TEXT NOT NULL CHECK (outcome IN ('allowed', 'denied', 'error')),
  detail TEXT NOT NULL,
  created_at_ms INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_security_audit_time
  ON security_audit_events(created_at_ms DESC);

INSERT OR IGNORE INTO d1_schema_version (version, description, applied_at_ms)
VALUES (2, 'madar_cloudflare_agents_platform_and_infra_control', 0);
