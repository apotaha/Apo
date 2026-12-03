import type { NavSectionId } from '../types/workspace';
import { SECTION_ARABIC_NAMES } from './egyptianAgentGuide';
import { buildOrderedCommandsReviewSummary } from './orderedCommandHistoryService';

export interface VisitedSectionRecord {
  sectionId: NavSectionId;
  label: string;
  timestamp: string;
}

export interface ClickedControlRecord {
  buttonLabel: string;
  sectionTitle: string;
  stageReached: number;
  timestamp: string;
}

export interface AssistantLiveSnapshot {
  connected: boolean;
  listening: boolean;
  micMuted: boolean;
  speaking: boolean;
  processing: boolean;
  micBlockedPendingGesture: boolean;
  statusNote: string;
  interimTranscript: string;
  lastTranscript: string;
  lastAgentReply: string;
  currentStage: number;
  currentStageTitle: string;
  activeSection: NavSectionId;
  activeSectionLabel: string;
  drawerOpen: boolean;
  recentSections: VisitedSectionRecord[];
  recentActions: ClickedControlRecord[];
  visibleUiControls: string[];
}

const DEFAULT_SNAPSHOT: AssistantLiveSnapshot = {
  connected: true,
  listening: false,
  micMuted: false,
  speaking: false,
  processing: false,
  micBlockedPendingGesture: false,
  statusNote: '',
  interimTranscript: '',
  lastTranscript: '',
  lastAgentReply: 'أنا المساعد الشخصي للعميد، متابع معاك شغلك لحظة بلحظة في كل صفحات التطبيق.',
  currentStage: 1,
  currentStageTitle: 'استقبال وتجهيز الطلب',
  activeSection: 'workspace',
  activeSectionLabel: SECTION_ARABIC_NAMES.workspace || 'غرفة التحكم',
  drawerOpen: false,
  recentSections: [
    {
      sectionId: 'workspace',
      label: SECTION_ARABIC_NAMES.workspace || 'غرفة التحكم',
      timestamp: '',
    },
  ],
  recentActions: [],
  visibleUiControls: [],
};

let currentSnapshot: AssistantLiveSnapshot = { ...DEFAULT_SNAPSHOT };
const listeners = new Set<(snapshot: AssistantLiveSnapshot) => void>();

export function getAssistantLiveSnapshot(): AssistantLiveSnapshot {
  return currentSnapshot;
}

export function publishAssistantLiveSnapshot(
  patch: Partial<AssistantLiveSnapshot>
): void {
  const next: AssistantLiveSnapshot = {
    ...currentSnapshot,
    ...patch,
  };
  const changed = (Object.keys(next) as Array<keyof AssistantLiveSnapshot>).some(
    (key) => next[key] !== currentSnapshot[key]
  );
  if (!changed) return;
  currentSnapshot = next;
  listeners.forEach((listener) => {
    try {
      listener(currentSnapshot);
    } catch {
      // ignore subscriber errors
    }
  });
}

export function subscribeAssistantLiveSnapshot(
  listener: (snapshot: AssistantLiveSnapshot) => void
): () => void {
  listeners.add(listener);
  listener(currentSnapshot);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * Scans interactive icons, buttons, and tabs currently visible on screen
 * so the assistant continuously sees every page element and control.
 */
export function scanVisibleScreenControls(): string[] {
  if (typeof document === 'undefined') return [];
  const mainRoot = document.querySelector<HTMLElement>('main[data-app-main="true"]') || document.body;
  const candidates = Array.from(
    mainRoot.querySelectorAll<HTMLElement>('button, [role="button"], [role="tab"], a[href]')
  );
  const seen = new Set<string>();
  const labels: string[] = [];

  for (const el of candidates) {
    if (
      el.closest('[data-live-speech-overlay="true"]') ||
      el.getAttribute('data-resize-grip') === 'true' ||
      el.getAttribute('data-speech-action') === 'true'
    ) {
      continue;
    }
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) continue;

    const raw =
      el.getAttribute('data-agent-label') ||
      el.getAttribute('aria-label') ||
      el.getAttribute('title') ||
      el.innerText ||
      '';
    const clean = raw.replace(/\s+/g, ' ').trim().slice(0, 48);
    if (!clean || clean.length < 2 || seen.has(clean)) continue;
    seen.add(clean);
    labels.push(clean);
    if (labels.length >= 28) break;
  }

  return labels;
}

/**
 * Builds a concise Arabic awareness summary describing the currently open page,
 * visited pages, clicked icons/buttons, visible screen icons, and active task.
 */
export function buildWorkspaceAwarenessSummary(extra?: {
  activeTaskTitle?: string;
}): string {
  const snap = currentSnapshot;
  const liveControls = scanVisibleScreenControls();
  const controlsList =
    liveControls.length > 0 ? liveControls : snap.visibleUiControls;

  const lines: string[] = [
    `الصفحة المفتوحة حالياً: ${snap.activeSectionLabel} (${snap.activeSection})`,
    `نافذة المراسلة العائمة: ${snap.drawerOpen ? 'مفتوحة الآن مع المساعد' : 'مغلقة'}`,
    `المرحلة الحالية: ${snap.currentStage}/6 (${snap.currentStageTitle})`,
  ];

  if (extra?.activeTaskTitle) {
    lines.push(`المهمة النشطة: ${extra.activeTaskTitle}`);
  }

  if (snap.recentSections.length > 0) {
    const pagesChain = snap.recentSections
      .slice(0, 6)
      .map((s) => s.label)
      .join(' ← ');
    lines.push(`آخر الصفحات التي فتحها المستخدم: ${pagesChain}`);
  }

  if (snap.recentActions.length > 0) {
    const clicksChain = snap.recentActions
      .slice(0, 8)
      .map((a) => `"${a.buttonLabel}" (${a.sectionTitle})`)
      .join('، ');
    lines.push(`آخر الأيقونات والأزرار التي ضغط عليها المستخدم: ${clicksChain}`);
  }

  if (controlsList.length > 0) {
    lines.push(`الأيقونات والأزرار الظاهرة أمامه الآن على الشاشة: ${controlsList.join(' | ')}`);
  }

  const orderedSummary = buildOrderedCommandsReviewSummary();
  if (orderedSummary) {
    lines.push(`حالة الأوامر المرتبة والمنفذة:\n${orderedSummary}`);
  }

  return lines.join('\n');
}

export function dispatchAssistantCommand(text: string): void {
  if (typeof window === 'undefined') return;
  const clean = text.trim();
  if (!clean) return;
  window.dispatchEvent(
    new CustomEvent('madar-assistant-command', { detail: { text: clean } })
  );
}

export function dispatchAssistantMicAction(
  action: 'start' | 'stop' | 'toggle'
): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(
    new CustomEvent('madar-assistant-mic-toggle', { detail: { action } })
  );
}

export function dispatchAssistantOpenDrawer(tab?: 'voice' | 'guide'): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(
    new CustomEvent('madar-assistant-open-chat', { detail: { tab } })
  );
}

export function dispatchAssistantSpeakStatus(): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent('madar-assistant-speak-last'));
}

export function dispatchAssistantFloatOverPages(forceFloat = true): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(
    new CustomEvent('madar-stage-ensure-floating', { detail: { forceFloat } })
  );
}
