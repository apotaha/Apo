import { useMemo, useState } from 'react';
import { Check, Copy, Send, Terminal as TerminalIcon, Trash2 } from 'lucide-react';
import type { TerminalLogEntry } from '../../types/workspace';

interface TerminalPaneProps {
  taskId: string;
  logs: TerminalLogEntry[];
  onSendCommand: (taskId: string, command: string) => void;
  onClearLogs: (taskId: string) => void;
}

type LogFilter = 'all' | TerminalLogEntry['level'];

export function TerminalPane({
  taskId,
  logs,
  onSendCommand,
  onClearLogs,
}: TerminalPaneProps) {
  const [filter, setFilter] = useState<LogFilter>('all');
  const [commandInput, setCommandInput] = useState('');
  const [copied, setCopied] = useState(false);

  const visibleLogs = useMemo(() => {
    if (filter === 'all') {
      return logs;
    }
    return logs.filter((entry) => entry.level === filter);
  }, [logs, filter]);

  const handleCopyAll = async () => {
    const content = visibleLogs.map((l) => `[${l.timestamp}] ${l.text}`).join('\n');
    try {
      await navigator.clipboard.writeText(content);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore restricted clipboard contexts
    }
  };

  const handleSubmitCommand = (e: React.FormEvent) => {
    e.preventDefault();
    if (!commandInput.trim()) {
      return;
    }
    onSendCommand(taskId, commandInput.trim());
    setCommandInput('');
  };

  const levelColor = (level: TerminalLogEntry['level']) => {
    switch (level) {
      case 'cmd':
        return 'text-blue-700 font-semibold';
      case 'success':
        return 'text-emerald-700 font-medium';
      case 'warn':
        return 'text-amber-700';
      case 'error':
        return 'text-red-600 font-medium';
      default:
        return 'text-slate-700';
    }
  };

  return (
    <div className="glass-panel rounded-2xl text-slate-900 overflow-hidden flex flex-col h-full">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/80 bg-rose-50/50 px-4 py-2.5">
        <div className="flex items-center gap-2">
          <TerminalIcon className="h-4 w-4 text-rose-600" aria-hidden="true" />
          <span className="text-xs sm:text-sm font-semibold text-slate-900">الطرفية وسجل الأوامر</span>
          <span className="text-[11px] text-slate-500">· سجل الأوامر والمخرجات</span>
        </div>

        <div className="flex items-center gap-2">
          <select
            aria-label="تصفية سجل الطرفية"
            value={filter}
            onChange={(e) => setFilter(e.target.value as LogFilter)}
            className="h-8 rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-700 focus:border-blue-500 focus:outline-none"
          >
            <option value="all">جميع السجلات</option>
            <option value="cmd">الأوامر</option>
            <option value="success">النجاح</option>
            <option value="warn">التنبيهات</option>
            <option value="error">الأخطاء</option>
          </select>

          <button
            type="button"
            onClick={handleCopyAll}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            {copied ? (
              <Check className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
            ) : (
              <Copy className="h-3.5 w-3.5 text-blue-600" aria-hidden="true" />
            )}
            <span>{copied ? 'نُسخ' : 'نسخ'}</span>
          </button>

          <button
            type="button"
            onClick={() => onClearLogs(taskId)}
            aria-label="مسح السجل المؤقت"
            className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-red-50 hover:text-red-600"
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">مسح</span>
          </button>
        </div>
      </div>

      <div
        dir="ltr"
        className="min-h-[220px] max-h-[340px] flex-1 overflow-y-auto bg-slate-50/90 p-4 font-mono text-xs leading-relaxed space-y-1.5 text-left"
      >
        {visibleLogs.length === 0 ? (
          <p className="text-slate-500 text-right" dir="rtl">
            لا توجد مخرجات مسجلة لهذا المرشح حالياً.
          </p>
        ) : (
          visibleLogs.map((entry) => (
            <div key={entry.id} className="flex items-start gap-3">
              <span className="shrink-0 tabular-nums text-slate-400 select-none">
                {entry.timestamp}
              </span>
              <span className={`break-all ${levelColor(entry.level)}`}>
                {entry.level === 'cmd' ? `$ ${entry.text}` : entry.text}
              </span>
            </div>
          ))
        )}
      </div>

      <form
        onSubmit={handleSubmitCommand}
        className="flex items-center gap-2 border-t border-slate-200/80 bg-white px-2.5 sm:px-3 py-2.5 w-full max-w-full min-w-0"
      >
        <input
          type="text"
          dir="ltr"
          value={commandInput}
          onChange={(e) => setCommandInput(e.target.value)}
          placeholder="npm run test"
          className="h-9 min-w-0 w-full flex-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 sm:px-3 font-mono text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:bg-white focus:outline-none text-left"
        />
        <button
          type="submit"
          className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-gradient-to-l from-blue-600 to-emerald-500 px-3 sm:px-3.5 text-xs font-semibold text-white hover:opacity-95 shrink-0"
        >
          <Send className="h-3.5 w-3.5" aria-hidden="true" />
          <span>إرسال</span>
        </button>
      </form>
    </div>
  );
}
