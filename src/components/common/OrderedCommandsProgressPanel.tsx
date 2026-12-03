import { useEffect, useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  Clock,
  ExternalLink,
  History,
  ListChecks,
  Loader2,
  Star,
  Volume2,
  X,
} from 'lucide-react';
import type { NavSectionId } from '../../types/workspace';
import {
  buildSpokenReviewOfCommands,
  getOrderedCommands,
  getSavedChatArchive,
  subscribeOrderedCommands,
  type OrderedCommandEntry,
  type SavedChatArchiveEntry,
} from '../../services/orderedCommandHistoryService';

interface OrderedCommandsProgressPanelProps {
  compact?: boolean;
  onJumpToLatestProgress: (cmd: OrderedCommandEntry) => void;
  onOpenExecutedCommandsPage: () => void;
  onSpeakReview?: (text: string) => void;
}

export function StarRatingRow({
  starsEarned,
  completed,
}: {
  starsEarned: number;
  completed: boolean;
}) {
  return (
    <div
      className={`inline-flex items-center gap-0.5 rounded-lg px-2 py-0.5 border ${
        completed
          ? 'border-amber-300 bg-amber-50 shadow-[0_0_12px_rgba(251,191,36,0.35)]'
          : 'border-slate-200 bg-white'
      }`}
      aria-label={`${starsEarned} من 5 نجوم`}
      title={
        completed
          ? 'تم إتمام المهمة بنجاح — 5 نجوم ذهبية'
          : `التقييم المرحلي: ${starsEarned} من 5 نجوم`
      }
    >
      {[1, 2, 3, 4, 5].map((idx) => {
        const filled = idx <= starsEarned;
        return (
          <Star
            key={idx}
            className={`h-3.5 w-3.5 transition-all ${
              filled
                ? 'fill-amber-400 text-amber-500 drop-shadow-[0_0_4px_rgba(245,158,11,0.55)]'
                : 'text-slate-300'
            }`}
          />
        );
      })}
    </div>
  );
}

export function OrderedCommandsProgressPanel({
  compact = false,
  onJumpToLatestProgress,
  onOpenExecutedCommandsPage,
  onSpeakReview,
}: OrderedCommandsProgressPanelProps) {
  const [commands, setCommands] = useState<OrderedCommandEntry[]>(() =>
    getOrderedCommands()
  );
  const [chatArchive, setChatArchive] = useState<SavedChatArchiveEntry[]>(() =>
    getSavedChatArchive()
  );
  const [reviewOpen, setReviewOpen] = useState(false);
  const [reviewTab, setReviewTab] = useState<'ordered' | 'executed' | 'near' | 'chat'>('ordered');

  useEffect(() => {
    const refresh = () => {
      setCommands(getOrderedCommands());
      setChatArchive(getSavedChatArchive());
    };
    refresh();
    return subscribeOrderedCommands(refresh);
  }, []);

  const executedCount = commands.filter((c) => c.status === 'completed').length;
  const nearCount = commands.filter(
    (c) => c.status !== 'completed' && c.status !== 'failed'
  ).length;
  const recentVisible = [...commands].reverse().slice(0, compact ? 3 : 5);

  const filteredModalCommands =
    reviewTab === 'executed'
      ? commands.filter((c) => c.status === 'completed').reverse()
      : reviewTab === 'near'
        ? commands
            .filter((c) => c.status !== 'completed' && c.status !== 'failed')
            .sort((a, b) => b.progressPercent - a.progressPercent)
        : [...commands].reverse();

  return (
    <div className="rounded-2xl border border-blue-200/90 bg-gradient-to-l from-slate-50 via-white to-amber-50/40 p-3 space-y-2.5 shadow-2xs">
      {/* Top Action Bar inside Messages Page */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-amber-400/20 text-amber-700 border border-amber-300">
            <ListChecks className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <p className="text-xs font-extrabold text-slate-900 truncate">
              خطة الأوامر بالترتيب ({commands.length})
            </p>
            <p className="text-[10px] font-semibold text-slate-600 truncate">
              منفّذة 5★: {executedCount} · قريبة/جارية: {nearCount}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {onSpeakReview && (
            <button
              type="button"
              onClick={() => onSpeakReview(buildSpokenReviewOfCommands())}
              className="inline-flex h-8 items-center gap-1 rounded-xl border border-rose-200 bg-rose-50 px-2.5 text-[11px] font-bold text-rose-700 hover:bg-rose-100 whitespace-nowrap"
            >
              <Volume2 className="h-3.5 w-3.5" />
              <span>مراجعة المساعد</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setReviewOpen((v) => !v)}
            className="inline-flex h-8 items-center gap-1 rounded-xl border border-indigo-200 bg-indigo-50 px-2.5 text-[11px] font-bold text-indigo-800 hover:bg-indigo-100 whitespace-nowrap"
          >
            <History className="h-3.5 w-3.5" />
            <span>سجل الدردشة والأوامر (حمادة العميد)</span>
          </button>

          <button
            type="button"
            onClick={onOpenExecutedCommandsPage}
            className="inline-flex h-8 items-center gap-1 rounded-xl bg-gradient-to-l from-amber-400 to-yellow-400 px-3 text-[11px] font-extrabold text-slate-950 shadow-xs hover:opacity-95 whitespace-nowrap"
          >
            <Star className="h-3.5 w-3.5 fill-slate-950" />
            <span>صفحة الأوامر المنفّذة</span>
          </button>
        </div>
      </div>

      {/* Live Task Plan Steps + Clickable Loading Progress + 5-Star Track */}
      {recentVisible.length > 0 && (
        <div className="space-y-2">
          {recentVisible.map((cmd) => {
            const isCompleted = cmd.status === 'completed';
            return (
              <div
                key={cmd.id}
                className={`rounded-xl border p-2.5 space-y-2 transition-colors ${
                  isCompleted
                    ? 'border-emerald-300 bg-emerald-50/70'
                    : 'border-blue-200 bg-white'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 min-w-0 flex-1">
                    <span className="inline-flex h-5 min-w-[26px] items-center justify-center rounded-md bg-slate-900 px-1.5 font-mono text-[10px] font-extrabold text-amber-300 shrink-0">
                      #{cmd.sequenceNumber}
                    </span>
                    <span className="text-xs font-bold text-slate-900 truncate">
                      {cmd.title}
                    </span>
                  </div>

                  {/* Clickable Loading / Progress Indicator -> Jumps Developer to Latest Assistant Point */}
                  <button
                    type="button"
                    onClick={() => onJumpToLatestProgress(cmd)}
                    title="اضغط للانتقال فوراً إلى آخر نقطة توصل إليها المساعد في هذه المهمة"
                    className={`inline-flex h-7 items-center gap-1.5 rounded-lg border px-2 text-[11px] font-bold transition-all cursor-pointer shrink-0 ${
                      isCompleted
                        ? 'border-emerald-400 bg-emerald-600 text-white hover:bg-emerald-700'
                        : 'border-blue-400 bg-blue-600 text-white hover:bg-blue-700 shadow-xs'
                    }`}
                  >
                    {isCompleted ? (
                      <CheckCircle2 className="h-3.5 w-3.5" />
                    ) : (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    )}
                    <span className="font-mono tabular-nums">{cmd.progressPercent}%</span>
                    <span className="hidden sm:inline">· آخر ما توصل إليه</span>
                    <ExternalLink className="h-3 w-3" />
                  </button>
                </div>

                {/* Progress Bar + Stars Beside the Stage Bar */}
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => onJumpToLatestProgress(cmd)}
                    aria-label={`الانتقال لآخر مرحلة في ${cmd.title}`}
                    className="flex-1 text-right group cursor-pointer"
                  >
                    <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-200 border border-slate-300/70">
                      <div
                        className={`h-full rounded-full transition-all duration-500 ${
                          isCompleted
                            ? 'bg-gradient-to-l from-emerald-500 to-teal-500'
                            : 'bg-gradient-to-l from-blue-600 via-sky-500 to-amber-400'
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
                  <div className="flex flex-wrap items-center gap-1.5">
                    {cmd.planSteps.slice(0, compact ? 3 : 5).map((step, sIdx) => (
                      <span
                        key={step.id}
                        className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10px] font-semibold ${
                          step.status === 'completed'
                            ? 'border-emerald-300 bg-emerald-100 text-emerald-900'
                            : step.status === 'current'
                              ? 'border-blue-300 bg-blue-100 text-blue-900'
                              : 'border-slate-200 bg-slate-50 text-slate-600'
                        }`}
                      >
                        {step.status === 'completed' ? (
                          <CheckCircle2 className="h-3 w-3 text-emerald-600 shrink-0" />
                        ) : step.status === 'current' ? (
                          <Loader2 className="h-3 w-3 animate-spin text-blue-600 shrink-0" />
                        ) : (
                          <Clock className="h-3 w-3 text-slate-400 shrink-0" />
                        )}
                        <span className="truncate max-w-[160px]">
                          {sIdx + 1}. {step.title}
                        </span>
                      </span>
                    ))}
                  </div>
                )}

                <div className="flex items-center justify-between gap-2 text-[10px] text-slate-600">
                  <span className="truncate">
                    <strong>آخر نقطة:</strong> {cmd.latestCheckpointNote}
                  </span>
                  <span className="font-mono shrink-0">{cmd.updatedAt}</span>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Review Drawer/Modal for Hamada El-Ameed */}
      {reviewOpen && (
        <div className="rounded-xl border-2 border-indigo-300 bg-white p-3 space-y-3 shadow-lg">
          <div className="flex items-center justify-between gap-2 border-b border-slate-200 pb-2">
            <div>
              <h3 className="text-xs sm:text-sm font-extrabold text-slate-900">
                أرشيف الدردشة والأوامر المرتّبة — حمادة العميد
              </h3>
              <p className="text-[11px] text-slate-600">
                راجع كل المحادثات السابقة، والأوامر التي أتمّها المساعد (★★★★★) والقريبة من الإتمام.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setReviewOpen(false)}
              aria-label="إغلاق المراجعة"
              className="flex h-7 w-7 items-center justify-center rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-100"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {(
              [
                ['ordered', `الكل بالترتيب (${commands.length})`],
                ['executed', `المنفّذة 5★ (${executedCount})`],
                ['near', `القريبة من الإتمام (${nearCount})`],
                ['chat', `سجل الدردشة (${chatArchive.length})`],
              ] as const
            ).map(([tabKey, tabLabel]) => (
              <button
                key={tabKey}
                type="button"
                onClick={() => setReviewTab(tabKey)}
                className={`h-8 rounded-lg px-2.5 text-[11px] font-bold transition-colors ${
                  reviewTab === tabKey
                    ? 'bg-indigo-600 text-white'
                    : 'border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                }`}
              >
                {tabLabel}
              </button>
            ))}
          </div>

          <div className="max-h-60 overflow-y-auto space-y-2 pr-0.5">
            {reviewTab === 'chat' ? (
              chatArchive.length === 0 ? (
                <p className="text-xs text-slate-500 p-2">
                  لا توجد رسائل محفوظة في الأرشيف بعد — كل محادثة جديدة يتم حفظها تلقائياً هنا.
                </p>
              ) : (
                [...chatArchive].reverse().map((item) => (
                  <div
                    key={item.id}
                    className={`rounded-xl border p-2 text-xs space-y-1 ${
                      item.sender === 'user'
                        ? 'border-blue-200 bg-blue-50/70'
                        : 'border-slate-200 bg-slate-50'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 text-[10px] font-bold">
                      <span className={item.sender === 'user' ? 'text-blue-800' : 'text-emerald-800'}>
                        {item.sender === 'user' ? 'حمادة العميد' : 'المساعد الشخصي'}
                        {item.intentBadge ? ` · ${item.intentBadge}` : ''}
                      </span>
                      <span className="font-mono text-slate-500">{item.timestamp}</span>
                    </div>
                    <p className="text-slate-800 whitespace-pre-wrap leading-relaxed">
                      {item.text}
                    </p>
                  </div>
                ))
              )
            ) : filteredModalCommands.length === 0 ? (
              <p className="text-xs text-slate-500 p-2">
                لا توجد أوامر في هذا التصنيف حالياً.
              </p>
            ) : (
              filteredModalCommands.map((cmd) => (
                <div
                  key={cmd.id}
                  className="rounded-xl border border-slate-200 bg-slate-50/80 p-2.5 space-y-1.5 text-xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-slate-900 truncate">
                      #{cmd.sequenceNumber} · {cmd.title}
                    </span>
                    <StarRatingRow
                      starsEarned={cmd.starsEarned}
                      completed={cmd.status === 'completed'}
                    />
                  </div>
                  <p className="text-[11px] text-slate-600 line-clamp-2">
                    {cmd.commandText}
                  </p>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10px] font-semibold text-blue-700 truncate">
                      {cmd.currentStageLabel} ({cmd.progressPercent}%)
                    </span>
                    <button
                      type="button"
                      onClick={() => onJumpToLatestProgress(cmd)}
                      className="inline-flex h-7 items-center gap-1 rounded-lg bg-blue-600 px-2 text-[10px] font-bold text-white hover:bg-blue-700 shrink-0"
                    >
                      <span>فتح آخر نقطة</span>
                      <ArrowLeft className="h-3 w-3" />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
