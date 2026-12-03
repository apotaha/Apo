import { useState } from 'react';
import { Loader2, Menu, MessageSquareText, Plus, Volume2 } from 'lucide-react';
import type { NavSectionId } from '../../types/workspace';
import { speakEgyptianVoice } from '../../services/geminiLiveAudioService';
import { PWAInstallButton } from '../common/PWAInstallButton';

interface TopBarProps {
  activeSection: NavSectionId;
  onSelectSection: (section: NavSectionId) => void;
  onOpenMobileMenu: () => void;
  onOpenNewTask: () => void;
}

const PRIMARY_TABS: Array<{
  id: NavSectionId;
  label: string;
  activeColor: string;
}> = [
  {
    id: 'workspace',
    label: 'غرفة التحكم',
    activeColor:
      'bg-gradient-to-b from-blue-500 to-blue-600 text-white border-blue-400/50 shadow-[0_3px_0_#1e40af,0_6px_14px_-4px_rgba(37,99,235,0.45),inset_0_1.5px_0_rgba(255,255,255,0.45)]',
  },
  {
    id: 'dev_os',
    label: 'نظام المطور OS',
    activeColor:
      'bg-gradient-to-b from-slate-700 to-slate-900 text-white border-slate-600 shadow-[0_3px_0_#020617,0_6px_14px_-4px_rgba(15,23,42,0.45),inset_0_1.5px_0_rgba(255,255,255,0.3)]',
  },
  {
    id: 'telegram_studio',
    label: 'بوتات تيليجرام',
    activeColor:
      'bg-gradient-to-b from-sky-400 to-sky-600 text-white border-sky-300/60 shadow-[0_3px_0_#0369a1,0_6px_14px_-4px_rgba(14,165,233,0.45),inset_0_1.5px_0_rgba(255,255,255,0.45)]',
  },
  {
    id: 'chat',
    label: 'المحادثة الشاملة',
    activeColor:
      'bg-gradient-to-b from-emerald-500 to-emerald-600 text-white border-emerald-300/60 shadow-[0_3px_0_#047857,0_6px_14px_-4px_rgba(16,185,129,0.45),inset_0_1.5px_0_rgba(255,255,255,0.45)]',
  },
  {
    id: 'executed_commands',
    label: 'الأوامر المنفّذة',
    activeColor:
      'bg-gradient-to-b from-amber-300 to-amber-500 text-slate-950 border-amber-200 shadow-[0_3px_0_#b45309,0_6px_14px_-4px_rgba(245,158,11,0.45),inset_0_1.5px_0_rgba(255,255,255,0.75)]',
  },
  {
    id: 'phone_guard',
    label: 'حارس الهاتف',
    activeColor:
      'bg-gradient-to-b from-indigo-500 to-indigo-600 text-white border-indigo-300/60 shadow-[0_3px_0_#3730a3,0_6px_14px_-4px_rgba(79,70,229,0.45),inset_0_1.5px_0_rgba(255,255,255,0.45)]',
  },
  {
    id: 'browser',
    label: 'المتصفح',
    activeColor:
      'bg-gradient-to-b from-emerald-500 to-teal-600 text-white border-emerald-300/60 shadow-[0_3px_0_#0f766e,0_6px_14px_-4px_rgba(16,185,129,0.45),inset_0_1.5px_0_rgba(255,255,255,0.45)]',
  },
  {
    id: 'stages',
    label: 'المراحل',
    activeColor:
      'bg-gradient-to-b from-amber-300 to-amber-500 text-slate-950 border-amber-200 shadow-[0_3px_0_#b45309,0_6px_14px_-4px_rgba(245,158,11,0.45),inset_0_1.5px_0_rgba(255,255,255,0.75)]',
  },
  {
    id: 'rules',
    label: 'القواعد',
    activeColor:
      'bg-gradient-to-b from-rose-500 to-red-600 text-white border-rose-300/60 shadow-[0_3px_0_#991b1b,0_6px_14px_-4px_rgba(220,38,38,0.45),inset_0_1.5px_0_rgba(255,255,255,0.45)]',
  },
  {
    id: 'network',
    label: 'أمان الشبكة',
    activeColor:
      'bg-gradient-to-b from-emerald-500 to-emerald-600 text-white border-emerald-300/60 shadow-[0_3px_0_#047857,0_6px_14px_-4px_rgba(16,185,129,0.45),inset_0_1.5px_0_rgba(255,255,255,0.45)]',
  },
  {
    id: 'agents',
    label: 'الوكلاء',
    activeColor:
      'bg-gradient-to-b from-sky-400 to-cyan-600 text-white border-sky-300/60 shadow-[0_3px_0_#0e7490,0_6px_14px_-4px_rgba(14,165,233,0.45),inset_0_1.5px_0_rgba(255,255,255,0.45)]',
  },
  {
    id: 'live_ops',
    label: 'العمليات الذكية',
    activeColor:
      'bg-gradient-to-b from-[#ff5c8a] to-[#be123c] text-white border-rose-300/60 shadow-[0_3px_0_#881337,0_6px_14px_-4px_rgba(225,29,72,0.48),inset_0_1.5px_0_rgba(255,255,255,0.45)]',
  },
  {
    id: 'files',
    label: 'الملفات',
    activeColor:
      'bg-gradient-to-b from-amber-300 to-yellow-500 text-slate-950 border-amber-200 shadow-[0_3px_0_#a16207,0_6px_14px_-4px_rgba(234,179,8,0.45),inset_0_1.5px_0_rgba(255,255,255,0.75)]',
  },
  {
    id: 'code',
    label: 'الأكواد',
    activeColor:
      'bg-gradient-to-b from-indigo-500 to-indigo-600 text-white border-indigo-300/60 shadow-[0_3px_0_#3730a3,0_6px_14px_-4px_rgba(79,70,229,0.45),inset_0_1.5px_0_rgba(255,255,255,0.45)]',
  },
  {
    id: 'logs',
    label: 'السجل',
    activeColor:
      'bg-gradient-to-b from-teal-500 to-teal-600 text-white border-teal-300/60 shadow-[0_3px_0_#115e59,0_6px_14px_-4px_rgba(20,184,166,0.45),inset_0_1.5px_0_rgba(255,255,255,0.45)]',
  },
  {
    id: 'artifacts',
    label: 'المخرجات',
    activeColor:
      'bg-gradient-to-b from-green-500 to-green-600 text-white border-green-300/60 shadow-[0_3px_0_#166534,0_6px_14px_-4px_rgba(34,197,94,0.45),inset_0_1.5px_0_rgba(255,255,255,0.45)]',
  },
  {
    id: 'github_openclaw',
    label: 'GitHub & OpenClaw',
    activeColor:
      'bg-gradient-to-b from-slate-700 to-slate-900 text-white border-slate-600 shadow-[0_3px_0_#020617,0_6px_14px_-4px_rgba(15,23,42,0.45),inset_0_1.5px_0_rgba(255,255,255,0.3)]',
  },
  {
    id: 'cloud_infra',
    label: 'السحابة و OpenClaw',
    activeColor:
      'bg-gradient-to-b from-sky-400 to-blue-600 text-white border-sky-300/60 shadow-[0_3px_0_#1d4ed8,0_6px_14px_-4px_rgba(14,165,233,0.45),inset_0_1.5px_0_rgba(255,255,255,0.45)]',
  },
];

export function TopBar({
  activeSection,
  onSelectSection,
  onOpenMobileMenu,
  onOpenNewTask,
}: TopBarProps) {
  const [speakingGreeting, setSpeakingGreeting] = useState(false);

  const handleQuickSpeak = async () => {
    setSpeakingGreeting(true);
    try {
      await speakEgyptianVoice(
        'أنا المساعد الشخصي للعميد، خير يا فندم، أقدر أساعدك إزاي؟',
        'egyptian_female'
      );
    } finally {
      setSpeakingGreeting(false);
    }
  };

  return (
    <header
      style={{ perspective: '1000px' }}
      className="sticky top-0 z-30 flex h-12 lg:h-14 items-center justify-between gap-2 border-b border-slate-200/90 bg-gradient-to-b from-white via-[#fafcff] to-[#eff4fc] backdrop-blur-2xl px-2.5 sm:px-5 shadow-[0_10px_28px_-12px_rgba(37,99,235,0.22),0_3px_0_0_rgba(226,232,240,0.85),inset_0_1.5px_0_rgba(255,255,255,0.98)]"
    >
      <div className="flex items-center gap-2 min-w-0">
        <button
          type="button"
          onClick={onOpenMobileMenu}
          aria-label="فتح القائمة الجانبية"
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-slate-200/90 bg-gradient-to-b from-white to-slate-100 text-slate-700 shadow-[0_2.5px_0_#cbd5e1,0_4px_10px_-4px_rgba(15,23,42,0.12),inset_0_1.5px_0_#ffffff] active:translate-y-[1.5px] hover:bg-slate-50 transition-all lg:hidden"
        >
          <Menu className="h-4 w-4" />
        </button>

        <button
          type="button"
          data-plain-btn="true"
          onClick={() => onSelectSection('workspace')}
          className="text-xs sm:text-sm font-bold bg-gradient-to-r from-blue-600 via-emerald-600 to-rose-500 bg-clip-text text-transparent whitespace-nowrap truncate"
        >
          مساحة عمل الوكلاء
        </button>
      </div>

      <nav
        aria-label="تبويبات غرفة التحكم"
        className="hidden xl:flex items-center gap-1 overflow-x-auto no-scrollbar py-1"
      >
        {PRIMARY_TABS.map((tab) => {
          const isActive = activeSection === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => onSelectSection(tab.id)}
              className={`px-2.5 py-1 text-[11px] font-bold rounded-lg border transition-all whitespace-nowrap shrink-0 active:translate-y-[1.5px] ${
                isActive
                  ? `-translate-y-[1px] ${tab.activeColor}`
                  : 'border-slate-200/90 bg-gradient-to-b from-white to-slate-100/95 text-slate-700 shadow-[0_2px_0_#cbd5e1,inset_0_1px_0_#ffffff] hover:text-slate-900 hover:-translate-y-[1px]'
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </nav>

      <div className="flex items-center gap-1.5 shrink-0">
        <PWAInstallButton compact />

        <button
          type="button"
          onClick={() => void handleQuickSpeak()}
          aria-label="تحدّث مع المساعد الشخصي للعميد"
          title="تحدّث مع المساعد الشخصي للعميد"
          className="inline-flex h-8 w-8 items-center justify-center rounded-xl border border-rose-200 bg-gradient-to-b from-white to-rose-50 text-rose-600 shadow-[0_2.5px_0_#fecdd3,inset_0_1.5px_0_#ffffff] hover:bg-rose-100 active:translate-y-[1.5px] transition-all shrink-0"
        >
          {speakingGreeting ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Volume2 className="h-3.5 w-3.5" />
          )}
        </button>

        <button
          type="button"
          onClick={() => onSelectSection('chat')}
          aria-label="المحادثة الشاملة"
          className={`xl:hidden inline-flex h-8 items-center gap-1 rounded-xl border px-2 sm:px-2.5 py-1 text-[11px] font-bold transition-all whitespace-nowrap shrink-0 active:translate-y-[1.5px] ${
            activeSection === 'chat'
              ? 'border-emerald-400 bg-gradient-to-b from-emerald-500 to-emerald-600 text-white shadow-[0_2.5px_0_#047857,inset_0_1.5px_0_rgba(255,255,255,0.45)]'
              : 'border-emerald-200 bg-gradient-to-b from-white to-emerald-50 text-emerald-700 shadow-[0_2.5px_0_#a7f3d0,inset_0_1.5px_0_#ffffff] hover:bg-emerald-50'
          }`}
        >
          <MessageSquareText className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span className="hidden sm:inline">المحادثة</span>
        </button>

        <button
          type="button"
          onClick={onOpenNewTask}
          aria-label="مهمة جديدة"
          title="مهمة جديدة"
          className="inline-flex h-8 w-8 items-center justify-center rounded-xl border border-blue-400/50 bg-gradient-to-b from-blue-500 via-blue-600 to-emerald-600 text-white active:translate-y-[1.5px] hover:brightness-105 transition-all shrink-0 shadow-[0_2.5px_0_#1e3a8a,0_6px_14px_-6px_rgba(37,99,235,0.5),inset_0_1.5px_0_rgba(255,255,255,0.5)]"
        >
          <Plus className="h-4 w-4 shrink-0" aria-hidden="true" />
        </button>
      </div>
    </header>
  );
}
