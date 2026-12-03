import type { AgentTask, ExecutionStepItem, NavSectionId } from '../types/workspace';

export type OrderedCommandStatus =
  | 'pending'
  | 'in_progress'
  | 'near_completion'
  | 'completed'
  | 'paused'
  | 'failed';

export type OrderedCommandSource =
  | 'companion_voice'
  | 'command_hub'
  | 'workspace_task'
  | 'phone_control';

export interface OrderedPlanStep {
  id: string;
  title: string;
  status: 'completed' | 'current' | 'remaining' | 'error';
}

export interface OrderedCommandEntry {
  id: string;
  sequenceNumber: number;
  commandText: string;
  title: string;
  source: OrderedCommandSource;
  status: OrderedCommandStatus;
  progressPercent: number;
  starsEarned: number; // 0..5, always 5 when status === 'completed'
  planSteps: OrderedPlanStep[];
  currentStageIndex: number;
  currentStageLabel: string;
  linkedTaskId?: string;
  targetSection?: NavSectionId;
  assistantReply?: string;
  latestCheckpointNote: string;
  createdAt: string;
  updatedAt: string;
  createdAtMs: number;
  updatedAtMs: number;
}

const STORAGE_KEY = 'madar_ordered_commands_v1';
const CHAT_ARCHIVE_KEY = 'madar_hamada_chat_archive_v1';
const MAX_ENTRIES = 120;
const MAX_ARCHIVE_ITEMS = 200;

export interface SavedChatArchiveEntry {
  id: string;
  sender: 'user' | 'agent';
  text: string;
  channel: 'companion' | 'hub';
  timestamp: string;
  createdAtMs: number;
  intentBadge?: string;
  linkedTaskId?: string;
}

const listeners = new Set<() => void>();

function notifyListeners(): void {
  listeners.forEach((fn) => {
    try {
      fn();
    } catch {
      // ignore subscriber failure
    }
  });
}

export function subscribeOrderedCommands(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function computeStarsForProgress(
  status: OrderedCommandStatus,
  progressPercent: number
): number {
  if (status === 'completed' || progressPercent >= 100) return 5;
  if (progressPercent >= 80) return 4;
  if (progressPercent >= 60) return 3;
  if (progressPercent >= 35) return 2;
  if (progressPercent >= 12) return 1;
  return 0;
}

export function deriveOrderedStatus(
  rawStatus: AgentTask['status'] | OrderedCommandStatus,
  progressPercent: number
): OrderedCommandStatus {
  if (rawStatus === 'completed' || progressPercent >= 100) return 'completed';
  if (rawStatus === 'failed') return 'failed';
  if (rawStatus === 'paused') return 'paused';
  if (progressPercent >= 70) return 'near_completion';
  if (progressPercent > 0 || rawStatus === 'active' || rawStatus === 'in_progress') {
    return 'in_progress';
  }
  return 'pending';
}

function nowTimeString(): string {
  return new Date().toTimeString().slice(0, 8);
}

function loadRawCommands(): OrderedCommandEntry[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is OrderedCommandEntry => Boolean(item && typeof item === 'object' && 'id' in item))
      .sort((a, b) => a.sequenceNumber - b.sequenceNumber);
  } catch {
    return [];
  }
}

function saveRawCommands(entries: OrderedCommandEntry[]): void {
  if (typeof window === 'undefined') return;
  try {
    const sorted = [...entries]
      .sort((a, b) => a.sequenceNumber - b.sequenceNumber)
      .slice(-MAX_ENTRIES);
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(sorted));
  } catch {
    // ignore storage quota errors
  }
  notifyListeners();
}

export function getOrderedCommands(): OrderedCommandEntry[] {
  return loadRawCommands();
}

export function getExecutedCommands(): OrderedCommandEntry[] {
  return loadRawCommands().filter((c) => c.status === 'completed');
}

export function getNearlyCompletedCommands(): OrderedCommandEntry[] {
  return loadRawCommands()
    .filter((c) => c.status !== 'completed' && c.status !== 'failed')
    .sort((a, b) => b.progressPercent - a.progressPercent);
}

function buildStepsFromTask(steps: ExecutionStepItem[]): OrderedPlanStep[] {
  return steps.map((s) => ({
    id: s.id,
    title: s.title,
    status: s.status,
  }));
}

export function recordOrderedCommand(input: {
  commandText: string;
  title?: string;
  source: OrderedCommandSource;
  planSteps?: Array<{ id?: string; title: string; status?: OrderedPlanStep['status'] }>;
  progressPercent?: number;
  status?: OrderedCommandStatus;
  linkedTaskId?: string;
  targetSection?: NavSectionId;
  assistantReply?: string;
  latestCheckpointNote?: string;
}): OrderedCommandEntry {
  const existing = loadRawCommands();
  const nextSeq =
    existing.length > 0
      ? Math.max(...existing.map((e) => e.sequenceNumber)) + 1
      : 1;
  const cleanText = input.commandText.trim();
  const nowMs = Date.now();
  const timeStr = nowTimeString();
  const progress = Math.min(100, Math.max(0, Math.round(input.progressPercent ?? 15)));
  const status = input.status ?? deriveOrderedStatus('in_progress', progress);
  const rawSteps: Array<{ id?: string; title: string; status?: OrderedPlanStep['status'] }> =
    input.planSteps && input.planSteps.length > 0
      ? input.planSteps
      : [
          { title: 'استلام الأمر وتحديد الهدف', status: progress >= 25 ? 'completed' : 'current' },
          { title: 'تنفيذ الخطوة المطلوبة', status: progress >= 75 ? 'completed' : progress >= 25 ? 'current' : 'remaining' },
          { title: 'مراجعة النتيجة وتوثيقها', status: progress >= 100 ? 'completed' : 'remaining' },
        ];
  const steps: OrderedPlanStep[] = rawSteps.map((st, idx) => ({
    id: st.id || `ord-step-${nowMs}-${idx}`,
    title: st.title,
    status: st.status ?? (idx === 0 ? 'current' : 'remaining'),
  }));

  const currentIdx = Math.max(
    0,
    steps.findIndex((s) => s.status === 'current')
  );
  const currentStepTitle =
    status === 'completed'
      ? 'اكتملت جميع المراحل (5 نجوم)'
      : steps[currentIdx]?.title || 'جاري التنفيذ';

  const entry: OrderedCommandEntry = {
    id: `ord-${nowMs}-${Math.floor(Math.random() * 1000)}`,
    sequenceNumber: nextSeq,
    commandText: cleanText,
    title: (input.title || cleanText).slice(0, 80),
    source: input.source,
    status,
    progressPercent: progress,
    starsEarned: computeStarsForProgress(status, progress),
    planSteps: steps,
    currentStageIndex: currentIdx + 1,
    currentStageLabel: currentStepTitle,
    linkedTaskId: input.linkedTaskId,
    targetSection: input.targetSection ?? (input.linkedTaskId ? 'workspace' : undefined),
    assistantReply: input.assistantReply,
    latestCheckpointNote: input.latestCheckpointNote || currentStepTitle,
    createdAt: timeStr,
    updatedAt: timeStr,
    createdAtMs: nowMs,
    updatedAtMs: nowMs,
  };

  saveRawCommands([...existing, entry]);
  return entry;
}

export function updateOrderedCommand(
  commandId: string,
  patch: Partial<OrderedCommandEntry>
): OrderedCommandEntry | null {
  const existing = loadRawCommands();
  let updatedItem: OrderedCommandEntry | null = null;
  const next = existing.map((item) => {
    if (item.id !== commandId) return item;
    const progress =
      typeof patch.progressPercent === 'number'
        ? Math.min(100, Math.max(0, Math.round(patch.progressPercent)))
        : item.progressPercent;
    const status = patch.status ?? deriveOrderedStatus(item.status, progress);
    const starsEarned = computeStarsForProgress(status, progress);
    updatedItem = {
      ...item,
      ...patch,
      progressPercent: progress,
      status,
      starsEarned,
      updatedAt: nowTimeString(),
      updatedAtMs: Date.now(),
    };
    return updatedItem;
  });
  if (updatedItem) {
    saveRawCommands(next);
  }
  return updatedItem;
}

export function upsertTaskIntoOrderedCommands(
  task: AgentTask,
  source: OrderedCommandSource = 'workspace_task',
  preferredCommandId?: string
): OrderedCommandEntry {
  const existing = loadRawCommands();
  const existingMatch = existing.find(
    (c) => (preferredCommandId && c.id === preferredCommandId) || c.linkedTaskId === task.id
  );
  const progress = Math.min(100, Math.max(0, Math.round(task.progress)));
  const status = deriveOrderedStatus(task.status, progress);
  const steps = buildStepsFromTask(task.steps);
  const currentStep =
    steps.find((s) => s.status === 'current') ??
    steps[steps.length - 1];
  const latestNote =
    task.terminalLogs[task.terminalLogs.length - 1]?.text ||
    task.browserSession?.actionEvents?.[0]?.detail ||
    currentStep?.title ||
    task.title;

  if (existingMatch) {
    const updated = updateOrderedCommand(existingMatch.id, {
      title: task.title,
      linkedTaskId: task.id,
      status,
      progressPercent: progress,
      planSteps: steps.length > 0 ? steps : existingMatch.planSteps,
      currentStageIndex: Math.max(1, steps.findIndex((s) => s.status === 'current') + 1),
      currentStageLabel:
        status === 'completed'
          ? 'اكتملت المهمة بنجاح (5 نجوم)'
          : currentStep?.title || existingMatch.currentStageLabel,
      targetSection: 'workspace',
      latestCheckpointNote: latestNote,
    });
    if (updated) return updated;
  }

  return recordOrderedCommand({
    commandText: task.arabicPrompt || task.title,
    title: task.title,
    source,
    planSteps: steps,
    progressPercent: progress,
    status,
    linkedTaskId: task.id,
    targetSection: 'workspace',
    latestCheckpointNote: latestNote,
  });
}

export function syncOrderedCommandsWithTasks(tasks: AgentTask[]): void {
  const existing = loadRawCommands();
  if (tasks.length === 0) return;

  let changed = false;
  const byTaskId = new Map(tasks.map((t) => [t.id, t]));
  const updatedList = existing.map((cmd) => {
    if (!cmd.linkedTaskId) return cmd;
    const task = byTaskId.get(cmd.linkedTaskId);
    if (!task) return cmd;

    const progress = Math.min(100, Math.max(0, Math.round(task.progress)));
    const status = deriveOrderedStatus(task.status, progress);
    const stars = computeStarsForProgress(status, progress);
    const steps = buildStepsFromTask(task.steps);
    const currentIdx = Math.max(0, steps.findIndex((s) => s.status === 'current'));
    const stageLabel =
      status === 'completed'
        ? 'اكتملت المهمة بنجاح (5 نجوم)'
        : steps[currentIdx]?.title || cmd.currentStageLabel;
    const latestNote =
      task.terminalLogs[task.terminalLogs.length - 1]?.text ||
      task.browserSession?.actionEvents?.[0]?.label ||
      stageLabel;

    if (
      cmd.progressPercent !== progress ||
      cmd.status !== status ||
      cmd.starsEarned !== stars ||
      cmd.latestCheckpointNote !== latestNote ||
      cmd.planSteps.length !== steps.length
    ) {
      changed = true;
      return {
        ...cmd,
        title: task.title,
        progressPercent: progress,
        status,
        starsEarned: stars,
        planSteps: steps.length > 0 ? steps : cmd.planSteps,
        currentStageIndex: currentIdx + 1,
        currentStageLabel: stageLabel,
        latestCheckpointNote: latestNote,
        updatedAt: nowTimeString(),
        updatedAtMs: Date.now(),
      };
    }
    return cmd;
  });

  if (changed) {
    saveRawCommands(updatedList);
  }
}

export function clearOrderedCommands(): void {
  saveRawCommands([]);
}

export function appendSavedChatArchive(
  entry: Omit<SavedChatArchiveEntry, 'id' | 'createdAtMs'> & { id?: string }
): void {
  if (typeof window === 'undefined') return;
  try {
    const existing = getSavedChatArchive();
    const cleanText = entry.text.trim();
    if (!cleanText) return;
    if (existing.some((e) => e.id === entry.id)) return;
    const nextItem: SavedChatArchiveEntry = {
      id: entry.id || `arch-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      sender: entry.sender,
      text: cleanText,
      channel: entry.channel,
      timestamp: entry.timestamp || nowTimeString(),
      createdAtMs: Date.now(),
      intentBadge: entry.intentBadge,
      linkedTaskId: entry.linkedTaskId,
    };
    const merged = [...existing, nextItem].slice(-MAX_ARCHIVE_ITEMS);
    window.localStorage.setItem(CHAT_ARCHIVE_KEY, JSON.stringify(merged));
    notifyListeners();
  } catch {
    // ignore storage quota errors
  }
}

export function getSavedChatArchive(): SavedChatArchiveEntry[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(CHAT_ARCHIVE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as SavedChatArchiveEntry[]) : [];
  } catch {
    return [];
  }
}

export function buildOrderedCommandsReviewSummary(): string {
  const all = getOrderedCommands();
  if (all.length === 0) {
    return 'سجل الأوامر المرتبة فارغ حتى الآن (لا توجد أوامر مسجلة بعد).';
  }
  const executed = all.filter((c) => c.status === 'completed');
  const near = all
    .filter((c) => c.status !== 'completed' && c.status !== 'failed')
    .sort((a, b) => b.progressPercent - a.progressPercent);

  const lines: string[] = [
    `إجمالي الأوامر المحفوظة بالترتيب: ${all.length} | المنفذة بالكامل (5 نجوم): ${executed.length} | قيد التنفيذ/قريبة من الإتمام: ${near.length}`,
  ];

  if (executed.length > 0) {
    lines.push(
      `الأوامر المنفذة (★★★★★): ${executed
        .slice(-5)
        .map((c) => `#${c.sequenceNumber} "${c.title}"`)
        .join(' ، ')}`
    );
  }
  if (near.length > 0) {
    lines.push(
      `الأوامر القريبة من الإتمام أو الجارية: ${near
        .slice(0, 5)
        .map((c) => `#${c.sequenceNumber} "${c.title}" (${c.progressPercent}% · ${c.currentStageLabel})`)
        .join(' ، ')}`
    );
  }
  return lines.join('\n');
}

export function buildSpokenReviewOfCommands(): string {
  const all = getOrderedCommands();
  if (all.length === 0) {
    return 'أهلاً يا سيادة العميد! سجل الأوامر المرتبة لسه فاضي دلوقتي، وأول ما تطلب أي أمر أو مهمة هسجله بالترتيب مع متابعة خطواته والنجوم بتاعته.';
  }
  const executed = all.filter((c) => c.status === 'completed');
  const near = all
    .filter((c) => c.status !== 'completed' && c.status !== 'failed')
    .sort((a, b) => b.progressPercent - a.progressPercent);

  const parts: string[] = [
    `مراجعة الأوامر لحضرتك يا فندم: مسجل عندي ${all.length} أوامر بالترتيب.`,
  ];

  if (executed.length > 0) {
    parts.push(
      `تم تنفيذ ${executed.length} ${executed.length === 1 ? 'أمر بالكامل وحصل على 5 نجوم' : 'أوامر بالكامل وحصلت على 5 نجوم'}، آخرها: ${executed
        .slice(-2)
        .map((c) => `رقم ${c.sequenceNumber} "${c.title}"`)
        .join(' و ')}.`
    );
  } else {
    parts.push('مفيش أوامر مكتملة بالكامل 5 نجوم لسه.');
  }

  if (near.length > 0) {
    const closest = near[0];
    parts.push(
      `وأقرب أمر للإتمام حالياً هو الأمر رقم ${closest.sequenceNumber} "${closest.title}" بنسبة ${closest.progressPercent}% عند خطوة "${closest.currentStageLabel}".`
    );
  }

  return parts.join(' ');
}
