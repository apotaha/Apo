import { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  ExternalLink,
  History,
  ListChecks,
  Loader2,
  MessageCircle,
  Sparkles,
  Star,
  Trash2,
  Volume2,
} from 'lucide-react';
import type { AgentTask, NavSectionId } from '../../types/workspace';
import {
  buildSpokenReviewOfCommands,
  clearOrderedCommands,
  getOrderedCommands,
  getSavedChatArchive,
  subscribeOrderedCommands,
  type OrderedCommandEntry,
  type SavedChatArchiveEntry,
} from '../../services/orderedCommandHistoryService';
import { speakEgyptianVoice } from '../../services/geminiLiveAudioService';
import { StarRatingRow } from '../common/OrderedCommandsProgressPanel';

interface ExecutedCommandsViewProps {
  tasks: AgentTask[];
  onOpenTaskWindow: (taskId: string) => void;
  onSelectSection: (section: NavSectionId) => void;
  onOpenAssistantMessagesDrawer: () => void;
}

type ViewFilter = 'executed' | 'all_ordered' | 'near_completion' | 'chat_history';

export function ExecutedCommandsView({
  tasks,
  onOpenTaskWindow,
  onSelectSection,
  onOpenAssistantMessagesDrawer,
}: ExecutedCommandsViewProps) {
  const [commands, setCommands] = useState<OrderedCommandEntry[]>(() =>
    getOrderedCommands()
  );
  const [chatArchive, setChatArchive] = useState<SavedChatArchiveEntry[]>(() =>
    getSavedChatArchive()
  );
  const [activeFilter, setActiveFilter] = useState<ViewFilter>('all_ordered');
  const [speakingReview, setSpeakingReview] = useState(false);

  useEffect(() => {
    const sync = () => {
      setCommands(getOrderedCommands());
      setChatArchive(getSavedChatArchive());
    };
    sync();
    return subscribeOrderedCommands(sync);
  }, []);

  const executedCommands = commands.filter((c) => c.status === 'completed');
  const nearCompletionCommands = commands
    .filter((c) => c.status !== 'completed' && c.status !== 'failed')
    .sort((a, b) => b.progressPercent - a.progressPercent);

  const visibleCommands =
    activeFilter === 'executed'
      ? executedCommands
      : activeFilter === 'near_completion'
        ? nearCompletionCommands
        : commands;

  const handleJumpToLatestProgress = (cmd: OrderedCommandEntry) => {
    if (cmd.linkedTaskId && tasks.some((t) => t.id === cmd.linkedTaskId)) {
      onOpenTaskWindow(cmd.linkedTaskId);
      return;
    }
    if (cmd.targetSection) {
      onSelectSection(cmd.targetSection);
      return;
    }
    onSelectSection('workspace');
  };

  const handleVoiceReview = async () => {
    setSpeakingReview(true);
    try {
      await speakEgyptianVoice(buildSpokenReviewOfCommands(), 'egyptian_female');
    } finally {
      setSpeakingReview(false);
    }
  };

  return (
    <div className="space-y-4 w-full max-w-full min-w-0">
      {/* Header Panel */}
      <div className="glass-panel-elevated rounded-2xl p-4 sm:p-5 border-amber-300/80 bg-gradient-to-l from-amber-50/75 via-white to-blue-50/60 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-amber-400 via-yellow-500 to-blue-600 text-slate-950 shadow-sm">
              <ListChecks className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-base sm:text-lg font-extrabold text-slate-900">
                مركز الأوامر المرتّبة والأوامر التي تم تنفيذها — حمادة العميد
              </h1>
              <p className="text-xs sm:text-sm text-slate-600">
                متابعة كل الأوامر بالترتيب مع خطوات الخطة وعلامات التحميل القابلة للفتح والنجوم الخمس الذهبية عند الإتمام.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {/* Required Primary Button Inside This Same Page */}
            <button
              type="button"
              onClick={() => setActiveFilter('executed')}
              className={`inline-flex min-h-[42px] items-center gap-2 rounded-xl px-4 py-2 text-xs sm:text-sm font-extrabold transition-all shadow-sm cursor-pointer ${
                activeFilter === 'executed'
                  ? 'bg-gradient-to-l from-emerald-600 to-teal-600 text-white ring-2 ring-emerald-300'
                  : 'bg-gradient-to-l from-amber-400 to-yellow-400 text-slate-950 hover:opacity-95'
              }`}
            >
              <Star className="h-4 w-4 fill-current" />
              <span>عرض الأوامر التي تم تنفيذها ({executedCommands.length})</span>
            </button>

            <button
              type="button"
              disabled={speakingReview}
              onClick={() => void handleVoiceReview()}
              className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs font-bold text-rose-700 hover:bg-rose-100"
            >
              {speakingReview ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Volume2 className="h-4 w-4" />
              )}
              <span>مراجعة المساعد صوتياً</span>
            </button>

            <button
              type="button"
              onClick={onOpenAssistantMessagesDrawer}
              className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-blue-200 bg-blue-50 px-3.5 py-2 text-xs font-bold text-blue-700 hover:bg-blue-100"
            >
              <MessageCircle className="h-4 w-4" />
              <span>فتح رسائل المساعد</span>
            </button>
          </div>
        </div>

        {/* Summary KPIs */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
          <div className="rounded-xl border border-slate-200 bg-white p-3">
            <p className="text-[11px] font-semibold text-slate-500">إجمالي الأوامر بالترتيب</p>
            <p className="text-lg font-black text-slate-900 font-mono tabular-nums">
              {commands.length}
            </p>
          </div>
          <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3">
            <p className="text-[11px] font-semibold text-emerald-700">أوامر منفّذة (5 نجوم ★)</p>
            <p className="text-lg font-black text-emerald-800 font-mono tabular-nums">
              {executedCommands.length}
            </p>
          </div>
          <div className="rounded-xl border border-blue-200 bg-blue-50/70 p-3">
            <p className="text-[11px] font-semibold text-blue-700">قريبة من التنفيذ / جارية</p>
            <p className="text-lg font-black text-blue-800 font-mono tabular-nums">
              {nearCompletionCommands.length}
            </p>
          </div>
          <div className="rounded-xl border border-indigo-200 bg-indigo-50/70 p-3">
            <p className="text-[11px] font-semibold text-indigo-700">سجل دردشة حمادة العميد</p>
            <p className="text-lg font-black text-indigo-800 font-mono tabular-nums">
              {chatArchive.length}
            </p>
          </div>
        </div>

        {/* View Switch Tabs */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap gap-2">
            {(
              [
                ['all_ordered', `كل الأوامر بالترتيب (${commands.length})`],
                ['executed', `المنفّذة ★★★★★ (${executedCommands.length})`],
                ['near_completion', `القريبة من الإتمام (${nearCompletionCommands.length})`],
                ['chat_history', `مراجعة دردشة حمادة العميد (${chatArchive.length})`],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setActiveFilter(id)}
                className={`inline-flex h-9 items-center gap-1.5 rounded-xl border px-3 text-xs font-bold transition-colors ${
                  activeFilter === id
                    ? 'border-blue-600 bg-blue-600 text-white shadow-xs'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                {id === 'chat_history' && <History className="h-3.5 w-3.5" />}
                <span>{label}</span>
              </button>
            ))}
          </div>

          {commands.length > 0 && activeFilter !== 'chat_history' && (
            <button
              type="button"
              onClick={() => clearOrderedCommands()}
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-rose-200 bg-white px-2.5 text-[11px] font-bold text-rose-700 hover:bg-rose-50"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>مسح الأرشيف</span>
            </button>
          )}
        </div>
      </div>

      {/* Body Content */}
      {activeFilter === 'chat_history' ? (
        <div className="glass-panel rounded-2xl p-4 space-y-3">
          <h2 className="text-sm font-extrabold text-slate-900 flex items-center gap-2">
            <History className="h-4 w-4 text-indigo-600" />
            <span>السجل الكامل لمحادثات وأوامر حمادة العميد</span>
          </h2>
          {chatArchive.length === 0 ? (
            <p className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-xs text-slate-600">
              لا توجد رسائل محفوظة في الأرشيف بعد. كل رسالة أو أمر توجهه للمساعد سيُحفظ هنا تلقائياً لمراجعته في أي وقت.
            </p>
          ) : (
            <div className="space-y-2.5">
              {[...chatArchive].reverse().map((entry) => (
                <div
                  key={entry.id}
                  className={`rounded-xl border p-3 text-xs space-y-1.5 ${
                    entry.sender === 'user'
                      ? 'border-blue-200 bg-blue-50/70'
                      : 'border-slate-200 bg-white'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={`font-extrabold ${
                        entry.sender === 'user' ? 'text-blue-800' : 'text-emerald-800'
                      }`}
                    >
                      {entry.sender === 'user' ? 'حمادة العميد' : 'المساعد الشخصي'}
                      {entry.intentBadge ? ` · ${entry.intentBadge}` : ''}
                    </span>
                    <span className="font-mono text-[11px] text-slate-500">
                      {entry.timestamp}
                    </span>
                  </div>
                  <p className="text-slate-800 whitespace-pre-wrap leading-relaxed">
                    {entry.text}
                  </p>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : visibleCommands.length === 0 ? (
        <div className="glass-panel rounded-2xl p-6 text-center space-y-3">
          <Sparkles className="h-8 w-8 text-amber-500 mx-auto" />
          <p className="text-sm font-bold text-slate-800">
            {activeFilter === 'executed'
              ? 'لا توجد أوامر مكتملة 5 نجوم في السجل حتى الآن — أكمل أول أمر من الدردشة وسيظهر هنا فوراً.'
              : 'سجل الأوامر المرتّبة فارغ حالياً — ابدأ بأي أمر صوتي أو نصي في صفحة الرسائل.'}
          </p>
          <button
            type="button"
            onClick={onOpenAssistantMessagesDrawer}
            className="inline-flex h-10 items-center gap-2 rounded-xl bg-blue-600 px-4 text-xs font-bold text-white hover:bg-blue-700"
          >
            <MessageCircle className="h-4 w-4" />
            <span>فتح الدردشة وتكليف المساعد</span>
          </button>
        </div>
      ) : (
        <div className="space-y-3">
          {visibleCommands.map((cmd) => {
            const isCompleted = cmd.status === 'completed';
            return (
              <div
                key={cmd.id}
                className={`glass-panel rounded-2xl p-4 space-y-3 border ${
                  isCompleted
                    ? 'border-emerald-300 bg-gradient-to-l from-emerald-50/60 via-white to-amber-50/40'
                    : 'border-blue-200 bg-white'
                }`}
              >
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                  <div className="flex items-start gap-2.5 min-w-0">
                    <span className="inline-flex h-7 min-w-[34px] shrink-0 items-center justify-center rounded-lg bg-slate-900 px-2 font-mono text-xs font-extrabold text-amber-300">
                      #{cmd.sequenceNumber}
                    </span>
                    <div className="min-w-0">
                      <h3 className="text-sm font-extrabold text-slate-900 truncate">
                        {cmd.title}
                      </h3>
                      <p className="text-xs text-slate-600 line-clamp-2">
                        {cmd.commandText}
                      </p>
                    </div>
                  </div>

                  {/* Clickable Loading Progress Button -> Jumps straight to Latest Assistant Point */}
                  <button
                    type="button"
                    onClick={() => handleJumpToLatestProgress(cmd)}
                    className={`inline-flex min-h-[38px] items-center gap-2 rounded-xl px-3.5 py-1.5 text-xs font-extrabold text-white transition-all cursor-pointer shrink-0 shadow-xs ${
                      isCompleted
                        ? 'bg-emerald-600 hover:bg-emerald-700'
                        : 'bg-blue-600 hover:bg-blue-700'
                    }`}
                  >
                    {isCompleted ? (
                      <CheckCircle2 className="h-4 w-4" />
                    ) : (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    )}
                    <span className="font-mono tabular-nums">{cmd.progressPercent}%</span>
                    <span>الانتقال لآخر نقطة توصل إليها المساعد</span>
                    <ExternalLink className="h-3.5 w-3.5" />
                  </button>
                </div>

                {/* Progress Bar & 5 Golden Stars Row */}
                <div className="flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    onClick={() => handleJumpToLatestProgress(cmd)}
                    className="flex-1 min-w-[180px] cursor-pointer text-right"
                    title="اضغط للانتقال إلى آخر مرحلة وصل إليها المساعد"
                  >
                    <div className="h-3 w-full overflow-hidden rounded-full bg-slate-200 border border-slate-300/80">
                      <div
                        className={`h-full rounded-full transition-all duration-500 ${
                          isCompleted
                            ? 'bg-gradient-to-l from-emerald-500 to-teal-500'
                            : 'bg-gradient-to-l from-blue-600 via-indigo-500 to-amber-400'
                        }`}
                        style={{ width: `${Math.max(6, cmd.progressPercent)}%` }}
                      />
                    </div>
                  </button>

                  <StarRatingRow
                    starsEarned={cmd.starsEarned}
                    completed={isCompleted}
                  />
                </div>

                {/* Agreed Plan Steps Checklist */}
                {cmd.planSteps.length > 0 && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                    {cmd.planSteps.map((step, sIdx) => (
                      <div
                        key={step.id}
                        className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-xs font-semibold ${
                          step.status === 'completed'
                            ? 'border-emerald-300 bg-emerald-50 text-emerald-950'
                            : step.status === 'current'
                              ? 'border-blue-300 bg-blue-50 text-blue-950'
                              : 'border-slate-200 bg-slate-50 text-slate-600'
                        }`}
                      >
                        {step.status === 'completed' ? (
                          <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
                        ) : step.status === 'current' ? (
                          <Loader2 className="h-4 w-4 animate-spin text-blue-600 shrink-0" />
                        ) : (
                          <Clock className="h-4 w-4 text-slate-400 shrink-0" />
                        )}
                        <span className="truncate">
                          {sIdx + 1}. {step.title}
                        </span>
                      </div>
                    ))}
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600 pt-1 border-t border-slate-200/70">
                  <span>
                    <strong>آخر ما توصل إليه المساعد:</strong> {cmd.latestCheckpointNote}
                  </span>
                  <span className="font-mono text-slate-500">
                    تم الإنشاء: {cmd.createdAt} · آخر تحديث: {cmd.updatedAt}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
