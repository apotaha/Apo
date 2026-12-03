export type NavSectionId =
  | 'workspace'
  | 'dev_os'
  | 'telegram_studio'
  | 'chat'
  | 'phone_guard'
  | 'browser'
  | 'stages'
  | 'rules'
  | 'network'
  | 'agents'
  | 'live_ops'
  | 'terminal'
  | 'files'
  | 'code'
  | 'logs'
  | 'artifacts'
  | 'projects'
  | 'memory'
  | 'schedule'
  | 'api_keys'
  | 'cloud_infra'
  | 'github_openclaw'
  | 'executed_commands'
  | 'settings';

export type TaskStatus = 'active' | 'completed' | 'scheduled' | 'paused' | 'failed';

export type WorkspacePaneTab = 'browser' | 'terminal' | 'code' | 'split';

export type AgentStatus = 'available' | 'working' | 'waiting' | 'completed' | 'failed';

export type EngineConnectionStatus =
  | 'disconnected'
  | 'connecting'
  | 'connected'
  | 'error'
  | 'demo_simulation';

export type BrowserSessionState =
  | 'connected'
  | 'working'
  | 'paused'
  | 'error'
  | 'awaiting_connection'
  | 'demo_simulation';

export type WorkspaceWindowId =
  | 'browser'
  | 'execution'
  | 'events'
  | 'terminal'
  | 'files'
  | 'code'
  | 'agents'
  | 'preview';

export interface WindowLayoutState {
  id: WorkspaceWindowId;
  title: string;
  visible: boolean;
  minimized: boolean;
  span: '1' | '2' | 'full';
  order: number;
  heightPx: number;
}

export interface BrowserTabItem {
  id: string;
  title: string;
  url: string;
  active: boolean;
}

export interface BrowserCursorState {
  xPercent: number;
  yPercent: number;
  visible: boolean;
  clicking: boolean;
  clickId: number;
  targetLabel?: string;
}

export interface BrowserTypedInputState {
  fieldId: string;
  fieldLabel: string;
  value: string;
  isTyping: boolean;
}

export type AgentActionType =
  | 'open_browser'
  | 'navigate'
  | 'search'
  | 'click'
  | 'type_text'
  | 'scroll'
  | 'open_tab'
  | 'close_tab'
  | 'download_file'
  | 'create_project'
  | 'run_test'
  | 'save_results';

export interface AgentActionEvent {
  id: string;
  timestamp: string;
  type: AgentActionType;
  label: string;
  detail: string;
  target?: string;
  status: 'done' | 'running' | 'pending' | 'error';
  coords?: { xPercent: number; yPercent: number };
  isDemo?: boolean;
}

export interface BrowserSessionPreview {
  currentUrl: string;
  pageTitle: string;
  viewportMode: 'desktop' | 'mobile';
  sessionState: BrowserSessionState;
  tabs: BrowserTabItem[];
  canGoBack: boolean;
  canGoForward: boolean;
  scrollYPercent: number;
  activePageId: 'search_home' | 'product_catalog' | 'checkout_form' | 'test_report';
  cursor: BrowserCursorState;
  typedInputs: Record<string, string>;
  activeTypingField: BrowserTypedInputState | null;
  previewHeadings: string[];
  previewDescription: string;
  actionEvents: AgentActionEvent[];
  remoteStreamUrl?: string;
  generatedPreviewHtml?: string;
}

export interface TerminalLogEntry {
  id: string;
  timestamp: string;
  level: 'cmd' | 'info' | 'warn' | 'success' | 'error';
  text: string;
}

export interface ProjectFileNode {
  id: string;
  name: string;
  path: string;
  kind: 'folder' | 'file';
  language?: 'typescript' | 'tsx' | 'json' | 'css' | 'markdown';
  status?: 'modified' | 'added' | 'unchanged';
  children?: ProjectFileNode[];
}

export interface CodeFileChange {
  path: string;
  language: 'typescript' | 'tsx' | 'json' | 'css' | 'markdown';
  changeType: 'modified' | 'added' | 'deleted';
  additions: number;
  deletions: number;
  content: string;
  diffSummary: string;
  diffLines: Array<{
    type: 'context' | 'add' | 'remove';
    lineNumber: string;
    content: string;
  }>;
}

export interface ExecutionStepItem {
  id: string;
  title: string;
  status: 'completed' | 'current' | 'remaining' | 'error';
  durationLabel?: string;
}

export interface AgentTask {
  id: string;
  title: string;
  arabicPrompt: string;
  projectId: string;
  projectName: string;
  agentId: string;
  agentName: string;
  status: TaskStatus;
  progress: number;
  createdAt: string;
  startedAt: string;
  durationLabel: string;
  updatedAt: string;
  scheduledFor?: string;
  timezone?: string;
  executionMode: 'cloud_sandbox' | 'browser_automation' | 'repo_pr';
  isDemo: boolean;
  steps: ExecutionStepItem[];
  warningsAndErrors: Array<{ id: string; level: 'warn' | 'error'; message: string; timestamp: string }>;
  browserSession: BrowserSessionPreview;
  terminalLogs: TerminalLogEntry[];
  fileTree: ProjectFileNode[];
  codeChanges: CodeFileChange[];
  previewResultUrl: string;
  previewResultSummary: string;
}

export interface SpecializedAgent {
  id: string;
  codeName: string;
  name: string;
  specialty: string;
  description: string;
  status: AgentStatus;
  currentTaskTitle: string;
  assignedTaskIds: string[];
  capabilities: string[];
  operationLogs: Array<{ id: string; timestamp: string; message: string; status: 'done' | 'running' | 'error' }>;
  lastUpdated: string;
  isDemo: boolean;
}

export interface ProjectItem {
  id: string;
  name: string;
  description: string;
  repository: string;
  branch: string;
  stack: string;
  status: 'in_progress' | 'ready' | 'archived';
  progress: number;
  lastWorkedAt: string;
  activeTasksCount: number;
  isDemo: boolean;
}

export type MemoryCategory = 'decision' | 'architecture' | 'constraint' | 'info';

export interface MemoryEntry {
  id: string;
  projectId: string;
  projectName: string;
  title: string;
  content: string;
  category: MemoryCategory;
  createdAt: string;
  author: string;
  isDemo: boolean;
}

export type RecurrencePattern = 'once' | 'daily' | 'weekly' | 'cron';

export interface ScheduledTaskItem {
  id: string;
  title: string;
  arabicPrompt: string;
  projectId: string;
  projectName: string;
  agentId: string;
  agentName: string;
  date: string;
  time: string;
  timezone: string;
  recurrence: RecurrencePattern;
  enabled: boolean;
  isDemo: boolean;
}

export type ArtifactType = 'zip' | 'apk' | 'video';

export interface DeliverableArtifact {
  id: string;
  name: string;
  type: ArtifactType;
  sizeLabel: string;
  projectId: string;
  projectName: string;
  taskId: string;
  taskTitle: string;
  createdAt: string;
  checksum: string;
  storageProvider: 'cloudflare_r2_demo';
  isDemo: boolean;
}

export type IntegrationProviderId = 'github' | 'cloudflare' | 'openclaw';

export interface IntegrationConfig {
  id: IntegrationProviderId;
  name: string;
  subtitle: string;
  endpointUrl: string;
  identifierLabel: string;
  identifierValue: string;
  secondaryLabel: string;
  secondaryValue: string;
  mode: 'demo' | 'cloud_ready';
  connectionState: 'disconnected_demo' | 'configured_awaiting_backend' | 'verified';
  lastCheckedAt: string;
  securityNote: string;
}

export interface NewTaskDraft {
  arabicPrompt: string;
  title: string;
  projectId: string;
  agentId: string;
  executionMode: AgentTask['executionMode'];
  scheduleNow: boolean;
  scheduledDate: string;
  scheduledTime: string;
  timezone: string;
}

export type AgentRuleSeverity = 'strict_block' | 'ask_before_action' | 'notify_only';

export type AgentRuleCategory = 'billing' | 'decision' | 'security' | 'publishing' | 'general';

export interface AgentRule {
  id: string;
  title: string;
  ruleText: string;
  category: AgentRuleCategory;
  severity: AgentRuleSeverity;
  enabled: boolean;
  isPrimaryReference: boolean;
  triggerKeywords: string[];
  createdAt: string;
  updatedAt: string;
}

export type AlertSoundPreset = 'crystal_chime' | 'executive_pulse' | 'warm_beacon';

export interface AgentDecisionChoice {
  id: string;
  label: string;
  description?: string;
  tone?: 'yes' | 'no' | 'neutral';
  actionKind?: 'approve' | 'reject' | 'execute_choice' | 'open_rules' | 'reply_prompt';
  followUpPrompt?: string;
}

export interface SuggestedChatChoice {
  id: string;
  label: string;
  description?: string;
  kind?: 'explore' | 'yes' | 'no' | 'execute_now' | 'schedule';
  followUpPrompt?: string;
}

export interface AgentAlertNotification {
  id: string;
  kind: 'task_completed' | 'agent_needs_user' | 'rule_checkpoint';
  title: string;
  egyptianMessage: string;
  detail: string;
  ruleId?: string;
  ruleTitle?: string;
  taskId?: string;
  taskTitle?: string;
  timestamp: string;
  requiresDecision: boolean;
  decisionStatus?: 'pending' | 'approved' | 'rejected';
  choices?: AgentDecisionChoice[];
}

export interface WhatsAppConfig {
  phoneNumber: string;
  autoPrepareOnTaskComplete: boolean;
  autoPrepareOnAlert: boolean;
  gatewayWebhookUrl: string;
}

export interface WhatsAppLinkDetail {
  label: string;
  url: string;
  explanation: string;
}

export type WhatsAppDeliveryStatus =
  | 'sent_from_agent_server'
  | 'server_unconfigured'
  | 'prepared_for_whatsapp_link'
  | 'sent_via_gateway'
  | 'gateway_failed';

export interface WhatsAppReportRecord {
  id: string;
  taskId: string;
  taskTitle: string;
  recipientDisplay: string;
  recipientInternational: string;
  fromDisplayNumber?: string;
  eventSummary: string;
  links: WhatsAppLinkDetail[];
  messageText: string;
  waMeUrl: string;
  status: WhatsAppDeliveryStatus;
  gatewayMessage?: string;
  createdAt: string;
}

export type VoicePersonaId = 'egyptian_female' | 'child' | 'young_man' | 'woman';

export type AiProviderId = 'gemini' | 'groq' | 'elevenlabs' | 'cloudflare_ai';

export type ProviderKeyStatus =
  | 'active'
  | 'verifying'
  | 'quota_exceeded'
  | 'rate_limited'
  | 'invalid'
  | 'paused'
  | 'error';

export type EncryptionMode = 'env_master_key' | 'local_file_fallback';

export interface ProviderKeyPublicRecord {
  id: string;
  provider: AiProviderId;
  label: string;
  maskedHint: string;
  status: ProviderKeyStatus;
  enabled: boolean;
  source: 'vault' | 'env_seed';
  usageCount: number;
  cooldownUntilMs: number | null;
  lastVerifiedAtMs: number | null;
  lastUsedAtMs: number | null;
  lastHttpStatus: number | null;
  lastError: string | null;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface ProviderKeyEventRecord {
  id: string;
  provider: AiProviderId;
  keyId: string | null;
  maskedHint: string;
  eventType: string;
  httpStatus: number | null;
  message: string;
  createdAtMs: number;
}

export interface ProviderSummaryStats {
  provider: AiProviderId;
  totalCount: number;
  activeCount: number;
  needsReviewCount: number;
  invalidCount: number;
  pausedCount: number;
  connectivityStatus:
    | 'connected'
    | 'degraded'
    | 'unconfigured'
    | 'all_invalid_or_exhausted';
  lastVerifiedAtMs: number | null;
  lastUsedAtMs: number | null;
  recentErrors: ProviderKeyEventRecord[];
}

export interface VaultAuthStatus {
  configured: boolean;
  authMode: 'env_passcode' | 'local_passcode' | 'needs_setup';
  authenticated: boolean;
  encryptionMode: EncryptionMode;
  productionHardened: boolean;
}

export interface VaultOverviewResponse {
  ok: boolean;
  encryptionMode: EncryptionMode;
  productionHardened: boolean;
  authMode: 'env_passcode' | 'local_passcode' | 'needs_setup';
  configured: boolean;
  providers: {
    gemini: ProviderSummaryStats;
    groq: ProviderSummaryStats;
    elevenlabs: ProviderSummaryStats;
    cloudflare_ai: ProviderSummaryStats;
  };
}

export interface ElevenLabsSlotStatus {
  slot: number;
  keyId?: string;
  label?: string;
  maskedHint?: string;
  envName: string;
  configured: boolean;
  status: 'ready' | 'cooldown' | 'invalid' | 'empty';
  keyStatus?: ProviderKeyStatus;
  usageCount: number;
  lastUsedAt: string | null;
  lastError: string | null;
}

export interface ElevenLabsPoolStatus {
  configuredCount: number;
  activeSlot: number | null;
  activeKeyId?: string | null;
  totalRotations: number;
  unlimitedPool?: boolean;
  slots: ElevenLabsSlotStatus[];
}

export interface VideoStoryScene {
  sceneNumber: number;
  visualTitle: string;
  visualDescription: string;
  cameraMotion?: string;
  layerSummary?: string;
  accentColor: string;
  characterPersona: VoicePersonaId;
  characterLabel: string;
  recastCharacterName?: string;
  egyptianDialogue: string;
  audioBase64?: string;
  mimeType?: string;
  voiceEngine?: 'elevenlabs' | 'gemini_tts';
  keySlotUsed?: number | null;
}

export interface VideoLayerAnalysis {
  durationLabel: string;
  aspectRatio: string;
  pacing: string;
  visualLayer: string;
  motionAndTransitionsLayer: string;
  audioAndMusicLayer: string;
  typographyAndOverlayLayer: string;
  originalCharacters: string[];
  recastCharacters: Array<{
    originalRole: string;
    newCharacterName: string;
    persona: VoicePersonaId;
    personaLabel: string;
    visualStyle: string;
  }>;
}

export interface GeneratedVideoStory {
  title: string;
  summary: string;
  sourceUrl?: string;
  sourceDurationLabel?: string;
  layerAnalysis?: VideoLayerAnalysis;
  scenes: VideoStoryScene[];
}

export interface IncomingWhatsAppCommand {
  id: string;
  from: string;
  text: string;
  intent:
    | 'approve'
    | 'reject'
    | 'open_site'
    | 'search'
    | 'create_task'
    | 'create_video'
    | 'build_deploy_app'
    | 'server_inspect'
    | 'chat';
  understoodSummary: string;
  agentReplyText: string;
  targetUrl?: string;
  searchQuery?: string;
  timestamp: string;
}

export type PhonePermissionId =
  | 'foreground_service'
  | 'boot_completed'
  | 'background_wakelock'
  | 'overlay_window'
  | 'vibration_control'
  | 'system_functions'
  | 'accessibility_control'
  | 'notification_listener'
  | 'app_monitor_packages'
  | 'screen_capture_vision'
  | 'mic_and_calls'
  | 'storage_downloads';

export type VibrationPatternPreset =
  | 'short_tap'
  | 'command_start'
  | 'decision_urgent'
  | 'task_done'
  | 'continuous_pulse'
  | 'stop';

export interface BackgroundPendingAlert {
  id: string;
  title: string;
  body: string;
  source: 'whatsapp_closed_app' | 'command_executed' | 'decision_required';
  urgent: boolean;
  taskId?: string;
  commandText?: string;
  createdAt: string;
}

export interface PhonePermissionState {
  id: PhonePermissionId;
  androidConstant: string;
  title: string;
  description: string;
  granted: boolean;
  browserSupported: boolean;
  modeLabel: string;
}

export interface AnalyzedAndroidAppItem {
  packageName: string;
  appName: string;
  purposeArabic: string;
  permissionsSummary: string;
  riskLevel: 'safe' | 'caution' | 'high_risk';
  threatFindings: string;
  recommendedAction: string;
}

export interface PhoneFunctionExplanation {
  functionName: string;
  explanationArabic: string;
  securityTip: string;
}

export interface AndroidSecurityAnalysisReport {
  overallStatus: 'آمن' | 'يحتاج مراجعة' | 'خطر — هجوم أو تطبيق مشبوه';
  summaryArabic: string;
  analyzedApps: AnalyzedAndroidAppItem[];
  phoneFunctions: PhoneFunctionExplanation[];
  detectedAttackSignals: string[];
  analyzedAt: string;
}

export interface ConversationScreenshotAnalysis {
  platform: 'whatsapp' | 'facebook' | 'messenger' | 'other';
  detectedContactOrPage: string;
  extractedConversationText: string;
  suggestedReply: string;
  toneArabic: string;
  targetUrl?: string;
  requiresApprovalBeforeSend: boolean;
  approvalStatus: 'pending' | 'approved' | 'rejected' | 'sent';
}

export type PhoneAppScreenId =
  | 'home'
  | 'whatsapp'
  | 'facebook'
  | 'play_store'
  | 'downloads'
  | 'security_scan'
  | 'browser';

export interface PhoneControlStep {
  id: string;
  screen: PhoneAppScreenId;
  actionType: 'tap' | 'scroll' | 'type' | 'read' | 'download' | 'wait_approval';
  label: string;
  detail: string;
  xPercent: number;
  yPercent: number;
  typedText?: string;
  requiresUserApproval?: boolean;
  targetUrl?: string;
}

export interface PhoneControlSession {
  id: string;
  commandText: string;
  targetApp: PhoneAppScreenId;
  steps: PhoneControlStep[];
  currentStepIndex: number;
  status: 'idle' | 'running' | 'awaiting_approval' | 'completed' | 'paused';
  cursorX: number;
  cursorY: number;
  isTapping: boolean;
  tapId: number;
  scrollOffset: number;
  typedPreview: string;
  pendingApprovalMessage?: string;
  downloadProgress?: number;
  downloadFileName?: string;
  autoContinueWithoutPause?: boolean;
  askOnImportantDecisions?: boolean;
}

export type CommanderVerificationStatus =
  | 'verified_commander'
  | 'unverified_mismatch'
  | 'no_face_detected'
  | 'spoof_suspected'
  | 'reference_missing'
  | 'pending_ai_verification';

export interface CommanderReferenceProfile {
  ownerName: string;
  imageBase64: string;
  mimeType: string;
  previewUrl: string;
  enrolledAt: string;
}

export interface CommanderVerificationResult {
  verified: boolean;
  confidencePercent: number;
  detectedPersonStatus: CommanderVerificationStatus;
  ownerName: string;
  reasonArabic: string;
  capturedPreviewUrl?: string;
  checkedAt: string;
}

export interface VisionDetectedObject {
  nameArabic: string;
  category: string;
  confidencePercent: number;
  details: string;
}

export interface VisionImageAnalysisReport {
  modelUsed: string;
  modelStatus: 'ai_vision_active' | 'awaiting_gemini_secret' | 'fallback_error';
  source: 'upload' | 'camera';
  titleArabic: string;
  sceneOverviewArabic: string;
  detectedObjects: VisionDetectedObject[];
  extractedTextOcr: string;
  securityAndPrivacyNotes: string;
  requiresImportantDecision: boolean;
  importantDecisionQuestion?: string;
  recommendedActions: string[];
  spokenSummaryEgyptian: string;
  analyzedAt: string;
}

export type SecretaryCallScenario =
  | 'no_network'
  | 'phone_off'
  | 'busy'
  | 'normal_screening';

export interface SecretaryCallRecord {
  id: string;
  callerNumber: string;
  callerName: string;
  scenario: SecretaryCallScenario;
  callerMessage: string;
  secretaryReplyText: string;
  voiceEngineUsed:
    | 'elevenlabs_cached'
    | 'elevenlabs_live'
    | 'gemini_tts'
    | 'browser_offline_speech';
  handledOffline: boolean;
  reportedToCommanderWhatsApp: boolean;
  pendingWhatsAppSync: boolean;
  timestamp: string;
}

