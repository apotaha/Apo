import {
  AlertTriangle,
  CheckCircle2,
  Clock3,
  PauseCircle,
  PlayCircle,
  Radio,
  Sparkles,
} from 'lucide-react';
import type {
  AgentStatus,
  BrowserSessionState,
  TaskStatus,
} from '../../types/workspace';

export function TaskStatusLabel({ status }: { status: TaskStatus }) {
  switch (status) {
    case 'active':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-600 whitespace-nowrap">
          <PlayCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>يعمل</span>
        </span>
      );
    case 'completed':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-600 whitespace-nowrap">
          <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>مكتمل</span>
        </span>
      );
    case 'scheduled':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-600 whitespace-nowrap">
          <Clock3 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>مجدول</span>
        </span>
      );
    case 'paused':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-500 whitespace-nowrap">
          <PauseCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>متوقف</span>
        </span>
      );
    case 'failed':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-red-600 whitespace-nowrap">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>فشل</span>
        </span>
      );
  }
}

export function AgentStatusLabel({ status }: { status: AgentStatus }) {
  switch (status) {
    case 'available':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-600 whitespace-nowrap">
          <Radio className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>متاح</span>
        </span>
      );
    case 'working':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-600 whitespace-nowrap">
          <PlayCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>يعمل</span>
        </span>
      );
    case 'waiting':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-600 whitespace-nowrap">
          <Clock3 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>ينتظر</span>
        </span>
      );
    case 'completed':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-green-600 whitespace-nowrap">
          <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>مكتمل</span>
        </span>
      );
    case 'failed':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-red-600 whitespace-nowrap">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>فشل</span>
        </span>
      );
  }
}

export function BrowserSessionStatusLabel({ state }: { state: BrowserSessionState }) {
  switch (state) {
    case 'connected':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-600 whitespace-nowrap">
          <Radio className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>متصل</span>
        </span>
      );
    case 'working':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-600 whitespace-nowrap">
          <PlayCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>يعمل</span>
        </span>
      );
    case 'paused':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 whitespace-nowrap">
          <PauseCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>متوقف</span>
        </span>
      );
    case 'error':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-red-600 whitespace-nowrap">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>حدث خطأ</span>
        </span>
      );
    case 'demo_simulation':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-600 whitespace-nowrap">
          <Sparkles className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>وضع Demo (محاكاة)</span>
        </span>
      );
    case 'awaiting_connection':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-500 whitespace-nowrap">
          <Clock3 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>بانتظار الاتصال</span>
        </span>
      );
  }
}
