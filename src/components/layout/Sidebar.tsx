import {
  Activity,
  Bot,
  CalendarClock,
  ChevronLeft,
  ChevronRight,
  Cloud,
  Code2,
  Cpu,
  Database,
  FolderGit2,
  FolderTree,
  GitBranch,
  Globe,
  KeyRound,
  Layers,
  ListChecks,
  MessageSquareText,
  PackageCheck,
  Send,
  Settings2,
  ShieldCheck,
  Smartphone,
  Wifi,
  X,
} from 'lucide-react';
import type { NavSectionId } from '../../types/workspace';

interface SidebarProps {
  activeSection: NavSectionId;
  onSelectSection: (section: NavSectionId) => void;
  collapsed: boolean;
  onToggleCollapse: () => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  openWindowsCount: number;
  activeTasksCount: number;
  activeRulesCount?: number;
}

interface SidebarItem {
  id: NavSectionId;
  label: string;
  techLabel: string;
  icon: typeof Layers;
  accentBg: string;
  accentText: string;
  active3dClass: string;
  iconTileClass: string;
  count?: number;
}

export function Sidebar({
  activeSection,
  onSelectSection,
  collapsed,
  onToggleCollapse,
  mobileOpen,
  onCloseMobile,
  openWindowsCount,
  activeTasksCount,
  activeRulesCount = 0,
}: SidebarProps) {
  const controlRoomItems: SidebarItem[] = [
    {
      id: 'workspace',
      label: 'غرفة التحكم',
      techLabel: 'Workspace',
      icon: Layers,
      accentBg: 'bg-blue-50 border-blue-200',
      accentText: 'text-blue-600',
      active3dClass:
        'bg-gradient-to-b from-blue-500 to-blue-600 text-white border-blue-400/50 shadow-[0_4px_0_#1e40af,0_10px_18px_-6px_rgba(37,99,235,0.5),inset_0_1.5px_0_rgba(255,255,255,0.45)]',
      iconTileClass: 'bg-blue-50 text-blue-600 border-blue-200/80',
      count: openWindowsCount,
    },
    {
      id: 'dev_os',
      label: 'نظام المطور MADAR',
      techLabel: 'Developer OS',
      icon: Cpu,
      accentBg: 'bg-slate-900 border-slate-900',
      accentText: 'text-white',
      active3dClass:
        'bg-gradient-to-b from-slate-700 to-slate-900 text-white border-slate-600 shadow-[0_4px_0_#020617,0_10px_18px_-6px_rgba(15,23,42,0.5),inset_0_1.5px_0_rgba(255,255,255,0.3)]',
      iconTileClass: 'bg-slate-900 text-white border-slate-700',
    },
    {
      id: 'telegram_studio',
      label: 'بوتات تيليجرام',
      techLabel: 'Telegram Factory',
      icon: Send,
      accentBg: 'bg-sky-50 border-sky-200',
      accentText: 'text-sky-700',
      active3dClass:
        'bg-gradient-to-b from-sky-400 to-sky-600 text-white border-sky-300/60 shadow-[0_4px_0_#0369a1,0_10px_18px_-6px_rgba(14,165,233,0.48),inset_0_1.5px_0_rgba(255,255,255,0.45)]',
      iconTileClass: 'bg-sky-50 text-sky-700 border-sky-200/80',
    },
    {
      id: 'chat',
      label: 'المحادثة الشاملة',
      techLabel: 'AI Hub',
      icon: MessageSquareText,
      accentBg: 'bg-emerald-50 border-emerald-200',
      accentText: 'text-emerald-600',
      active3dClass:
        'bg-gradient-to-b from-emerald-500 to-emerald-600 text-white border-emerald-300/60 shadow-[0_4px_0_#047857,0_10px_18px_-6px_rgba(16,185,129,0.48),inset_0_1.5px_0_rgba(255,255,255,0.45)]',
      iconTileClass: 'bg-emerald-50 text-emerald-600 border-emerald-200/80',
    },
    {
      id: 'executed_commands',
      label: 'الأوامر المنفّذة',
      techLabel: 'Commands Log',
      icon: ListChecks,
      accentBg: 'bg-amber-50 border-amber-200',
      accentText: 'text-amber-700',
      active3dClass:
        'bg-gradient-to-b from-amber-400 to-amber-600 text-slate-950 border-amber-300/70 shadow-[0_4px_0_#b45309,0_10px_18px_-6px_rgba(245,158,11,0.48),inset_0_1.5px_0_rgba(255,255,255,0.75)]',
      iconTileClass: 'bg-amber-50 text-amber-700 border-amber-200/80',
    },
    {
      id: 'browser',
      label: 'المتصفح المباشر',
      techLabel: 'Browser',
      icon: Globe,
      accentBg: 'bg-emerald-50 border-emerald-200',
      accentText: 'text-emerald-600',
      active3dClass:
        'bg-gradient-to-b from-emerald-500 to-teal-600 text-white border-emerald-300/60 shadow-[0_4px_0_#0f766e,0_10px_18px_-6px_rgba(16,185,129,0.48),inset_0_1.5px_0_rgba(255,255,255,0.45)]',
      iconTileClass: 'bg-emerald-50 text-emerald-600 border-emerald-200/80',
    },
    {
      id: 'stages',
      label: 'مراحل النماذج',
      techLabel: 'Stages',
      icon: GitBranch,
      accentBg: 'bg-amber-50 border-amber-200',
      accentText: 'text-amber-600',
      active3dClass:
        'bg-gradient-to-b from-amber-300 to-amber-500 text-slate-950 border-amber-200 shadow-[0_4px_0_#b45309,0_10px_18px_-6px_rgba(245,158,11,0.48),inset_0_1.5px_0_rgba(255,255,255,0.75)]',
      iconTileClass: 'bg-amber-50 text-amber-600 border-amber-200/80',
    },
    {
      id: 'rules',
      label: 'قواعد الوكيل',
      techLabel: 'Rules',
      icon: ShieldCheck,
      accentBg: 'bg-red-50 border-red-200',
      accentText: 'text-red-600',
      active3dClass:
        'bg-gradient-to-b from-rose-500 to-red-600 text-white border-rose-300/60 shadow-[0_4px_0_#991b1b,0_10px_18px_-6px_rgba(220,38,38,0.48),inset_0_1.5px_0_rgba(255,255,255,0.45)]',
      iconTileClass: 'bg-red-50 text-red-600 border-red-200/80',
      count: activeRulesCount,
    },
    {
      id: 'network',
      label: 'أمان الشبكة',
      techLabel: 'Network',
      icon: Wifi,
      accentBg: 'bg-emerald-50 border-emerald-200',
      accentText: 'text-emerald-600',
      active3dClass:
        'bg-gradient-to-b from-emerald-500 to-emerald-600 text-white border-emerald-300/60 shadow-[0_4px_0_#047857,0_10px_18px_-6px_rgba(16,185,129,0.48),inset_0_1.5px_0_rgba(255,255,255,0.45)]',
      iconTileClass: 'bg-emerald-50 text-emerald-600 border-emerald-200/80',
    },
    {
      id: 'phone_guard',
      label: 'حارس الهاتف والتحكم',
      techLabel: 'Phone Guard',
      icon: Smartphone,
      accentBg: 'bg-indigo-50 border-indigo-200',
      accentText: 'text-indigo-600',
      active3dClass:
        'bg-gradient-to-b from-indigo-500 to-indigo-600 text-white border-indigo-300/60 shadow-[0_4px_0_#3730a3,0_10px_18px_-6px_rgba(79,70,229,0.48),inset_0_1.5px_0_rgba(255,255,255,0.45)]',
      iconTileClass: 'bg-indigo-50 text-indigo-600 border-indigo-200/80',
    },
    {
      id: 'agents',
      label: 'الوكلاء (15+)',
      techLabel: 'Agents',
      icon: Bot,
      accentBg: 'bg-sky-50 border-sky-200',
      accentText: 'text-sky-600',
      active3dClass:
        'bg-gradient-to-b from-sky-400 to-cyan-600 text-white border-sky-300/60 shadow-[0_4px_0_#0e7490,0_10px_18px_-6px_rgba(14,165,233,0.48),inset_0_1.5px_0_rgba(255,255,255,0.45)]',
      iconTileClass: 'bg-sky-50 text-sky-600 border-sky-200/80',
      count: activeTasksCount,
    },
    {
      id: 'live_ops',
      label: 'العمليات الذكية',
      techLabel: 'Live Ops',
      icon: Activity,
      accentBg: 'bg-rose-50 border-rose-200',
      accentText: 'text-rose-600',
      active3dClass:
        'bg-gradient-to-b from-[#ff5c8a] to-[#be123c] text-white border-rose-300/60 shadow-[0_4px_0_#881337,0_10px_18px_-6px_rgba(225,29,72,0.5),inset_0_1.5px_0_rgba(255,255,255,0.45)]',
      iconTileClass: 'bg-rose-50 text-rose-600 border-rose-200/80',
    },
    {
      id: 'files',
      label: 'ملفات المشروع',
      techLabel: 'Files',
      icon: FolderTree,
      accentBg: 'bg-yellow-50 border-yellow-200',
      accentText: 'text-amber-700',
      active3dClass:
        'bg-gradient-to-b from-amber-300 to-yellow-500 text-slate-950 border-amber-200 shadow-[0_4px_0_#a16207,0_10px_18px_-6px_rgba(234,179,8,0.45),inset_0_1.5px_0_rgba(255,255,255,0.75)]',
      iconTileClass: 'bg-yellow-50 text-amber-700 border-yellow-200/80',
    },
    {
      id: 'code',
      label: 'محرر الأكواد',
      techLabel: 'Code',
      icon: Code2,
      accentBg: 'bg-indigo-50 border-indigo-200',
      accentText: 'text-indigo-600',
      active3dClass:
        'bg-gradient-to-b from-indigo-500 to-indigo-600 text-white border-indigo-300/60 shadow-[0_4px_0_#3730a3,0_10px_18px_-6px_rgba(79,70,229,0.48),inset_0_1.5px_0_rgba(255,255,255,0.45)]',
      iconTileClass: 'bg-indigo-50 text-indigo-600 border-indigo-200/80',
    },
    {
      id: 'logs',
      label: 'سجل التنفيذ',
      techLabel: 'Logs',
      icon: Activity,
      accentBg: 'bg-teal-50 border-teal-200',
      accentText: 'text-teal-600',
      active3dClass:
        'bg-gradient-to-b from-teal-500 to-teal-600 text-white border-teal-300/60 shadow-[0_4px_0_#115e59,0_10px_18px_-6px_rgba(20,184,166,0.48),inset_0_1.5px_0_rgba(255,255,255,0.45)]',
      iconTileClass: 'bg-teal-50 text-teal-600 border-teal-200/80',
    },
  ];

  const managementItems: SidebarItem[] = [
    {
      id: 'projects',
      label: 'المشاريع',
      techLabel: 'Projects',
      icon: FolderGit2,
      accentBg: 'bg-blue-50 border-blue-200',
      accentText: 'text-blue-600',
      active3dClass:
        'bg-gradient-to-b from-blue-500 to-blue-600 text-white border-blue-400/50 shadow-[0_4px_0_#1e40af,0_10px_18px_-6px_rgba(37,99,235,0.5),inset_0_1.5px_0_rgba(255,255,255,0.45)]',
      iconTileClass: 'bg-blue-50 text-blue-600 border-blue-200/80',
    },
    {
      id: 'memory',
      label: 'الذاكرة الدائمة',
      techLabel: 'Memory',
      icon: Database,
      accentBg: 'bg-emerald-50 border-emerald-200',
      accentText: 'text-emerald-600',
      active3dClass:
        'bg-gradient-to-b from-emerald-500 to-emerald-600 text-white border-emerald-300/60 shadow-[0_4px_0_#047857,0_10px_18px_-6px_rgba(16,185,129,0.48),inset_0_1.5px_0_rgba(255,255,255,0.45)]',
      iconTileClass: 'bg-emerald-50 text-emerald-600 border-emerald-200/80',
    },
    {
      id: 'schedule',
      label: 'المهام المجدولة',
      techLabel: 'Schedule',
      icon: CalendarClock,
      accentBg: 'bg-amber-50 border-amber-200',
      accentText: 'text-amber-600',
      active3dClass:
        'bg-gradient-to-b from-amber-300 to-amber-500 text-slate-950 border-amber-200 shadow-[0_4px_0_#b45309,0_10px_18px_-6px_rgba(245,158,11,0.48),inset_0_1.5px_0_rgba(255,255,255,0.75)]',
      iconTileClass: 'bg-amber-50 text-amber-600 border-amber-200/80',
    },
    {
      id: 'artifacts',
      label: 'الملفات والنتائج',
      techLabel: 'Artifacts',
      icon: PackageCheck,
      accentBg: 'bg-green-50 border-green-200',
      accentText: 'text-green-600',
      active3dClass:
        'bg-gradient-to-b from-green-500 to-green-600 text-white border-green-300/60 shadow-[0_4px_0_#166534,0_10px_18px_-6px_rgba(34,197,94,0.48),inset_0_1.5px_0_rgba(255,255,255,0.45)]',
      iconTileClass: 'bg-green-50 text-green-600 border-green-200/80',
    },
    {
      id: 'api_keys',
      label: 'مفاتيح الذكاء (AI)',
      techLabel: 'API Keys',
      icon: KeyRound,
      accentBg: 'bg-violet-50 border-violet-200',
      accentText: 'text-violet-700',
      active3dClass:
        'bg-gradient-to-b from-violet-500 to-violet-700 text-white border-violet-300/60 shadow-[0_4px_0_#4c1d95,0_10px_18px_-6px_rgba(124,58,237,0.48),inset_0_1.5px_0_rgba(255,255,255,0.45)]',
      iconTileClass: 'bg-violet-50 text-violet-700 border-violet-200/80',
    },
    {
      id: 'github_openclaw',
      label: 'GitHub & OpenClaw',
      techLabel: 'Multi-GitHub',
      icon: FolderGit2,
      accentBg: 'bg-slate-900 border-slate-900',
      accentText: 'text-white',
      active3dClass:
        'bg-gradient-to-b from-slate-700 to-slate-900 text-white border-slate-600 shadow-[0_4px_0_#020617,0_10px_18px_-6px_rgba(15,23,42,0.5),inset_0_1.5px_0_rgba(255,255,255,0.3)]',
      iconTileClass: 'bg-slate-900 text-white border-slate-700',
    },
    {
      id: 'cloud_infra',
      label: 'السحابة و OpenClaw',
      techLabel: 'Cloud & Infra',
      icon: Cloud,
      accentBg: 'bg-sky-50 border-sky-200',
      accentText: 'text-sky-700',
      active3dClass:
        'bg-gradient-to-b from-sky-400 to-blue-600 text-white border-sky-300/60 shadow-[0_4px_0_#1d4ed8,0_10px_18px_-6px_rgba(14,165,233,0.48),inset_0_1.5px_0_rgba(255,255,255,0.45)]',
      iconTileClass: 'bg-sky-50 text-sky-700 border-sky-200/80',
    },
    {
      id: 'settings',
      label: 'الربط والإعدادات',
      techLabel: 'Settings',
      icon: Settings2,
      accentBg: 'bg-red-50 border-red-200',
      accentText: 'text-red-600',
      active3dClass:
        'bg-gradient-to-b from-rose-500 to-red-600 text-white border-rose-300/60 shadow-[0_4px_0_#991b1b,0_10px_18px_-6px_rgba(220,38,38,0.48),inset_0_1.5px_0_rgba(255,255,255,0.45)]',
      iconTileClass: 'bg-red-50 text-red-600 border-red-200/80',
    },
  ];

  const handleSelect = (id: NavSectionId) => {
    onSelectSection(id);
    onCloseMobile();
  };

  const renderGroup = (items: SidebarItem[]) =>
    items.map((item) => {
      const Icon = item.icon;
      const isActive = activeSection === item.id;
      return (
        <button
          key={item.id}
          type="button"
          onClick={() => handleSelect(item.id)}
          title={collapsed ? `${item.label} (${item.techLabel})` : undefined}
          className={`group relative flex w-full min-h-[44px] items-center justify-between rounded-xl px-2.5 py-2 text-sm font-bold border transition-all active:translate-y-[1.5px] focus-visible:outline-2 focus-visible:outline-blue-600 ${
            isActive
              ? `-translate-y-[1px] ${item.active3dClass}`
              : 'border-slate-200/90 bg-gradient-to-b from-white to-slate-100/90 text-slate-700 shadow-[0_3px_0_#cbd5e1,0_4px_10px_-6px_rgba(15,23,42,0.12),inset_0_1.5px_0_#ffffff] hover:-translate-y-[1px] hover:text-slate-900'
          }`}
        >
          <span className="flex items-center gap-2.5 min-w-0">
            <span
              className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border transition-transform ${
                isActive
                  ? 'border-white/30 bg-white/20 text-current shadow-inner'
                  : `${item.iconTileClass} shadow-[0_1.5px_0_rgba(15,23,42,0.08),inset_0_1px_0_rgba(255,255,255,0.75)]`
              }`}
            >
              <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
            </span>
            {!collapsed && (
              <span className="truncate whitespace-nowrap">{item.label}</span>
            )}
          </span>

          {!collapsed && typeof item.count === 'number' && item.count > 0 && (
            <span
              className={`font-mono tabular-nums text-xs ${
                isActive ? 'opacity-95 font-extrabold' : 'text-slate-500'
              }`}
            >
              {item.count}
            </span>
          )}
        </button>
      );
    });

  return (
    <>
      {mobileOpen && (
        <div
          className="fixed inset-0 z-40 bg-slate-900/35 backdrop-blur-xs lg:hidden"
          onClick={onCloseMobile}
          aria-hidden="true"
        />
      )}

      <aside
        aria-label="التنقل الرئيسي"
        style={{ perspective: '1200px' }}
        className={`fixed inset-y-0 right-0 z-50 flex flex-col border-l border-white/90 bg-gradient-to-l from-white via-[#fafcff] to-[#eff4fc] backdrop-blur-2xl shadow-[-14px_0_34px_-16px_rgba(37,99,235,0.22),-2px_0_0_0_rgba(226,232,240,0.85),inset_1.5px_0_0_rgba(255,255,255,0.98)] transition-transform duration-200 lg:static lg:translate-x-0 ${
          mobileOpen ? 'translate-x-0 w-72 shadow-2xl' : 'translate-x-full lg:translate-x-0'
        } ${collapsed ? 'lg:w-[76px]' : 'lg:w-[258px]'}`}
      >
        <div className="flex h-16 items-center justify-between border-b border-slate-200/80 bg-gradient-to-b from-white to-slate-50/70 px-4 shadow-[0_2px_8px_-4px_rgba(15,23,42,0.08)]">
          <div className="flex items-center gap-2.5 overflow-hidden">
            <div className="relative flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-blue-500 via-emerald-500 to-amber-400 text-white font-bold text-sm shadow-[0_3px_0_#1e40af,0_8px_16px_-6px_rgba(37,99,235,0.45),inset_0_1.5px_0_rgba(255,255,255,0.6)]">
              AI
            </div>
            {!collapsed && (
              <span className="truncate text-sm font-bold text-slate-900 whitespace-nowrap">
                غرفة التحكم
              </span>
            )}
          </div>

          <button
            type="button"
            onClick={onCloseMobile}
            aria-label="إغلاق القائمة"
            className="flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200 bg-gradient-to-b from-white to-slate-100 text-slate-600 shadow-[0_3px_0_#cbd5e1,inset_0_1px_0_#ffffff] hover:text-slate-900 active:translate-y-[1.5px] lg:hidden"
          >
            <X className="h-5 w-5" />
          </button>

          <button
            type="button"
            onClick={onToggleCollapse}
            aria-label={collapsed ? 'توسيع القائمة الجانبية' : 'طي القائمة الجانبية'}
            className="hidden lg:flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-gradient-to-b from-white to-slate-100 text-slate-600 shadow-[0_2.5px_0_#cbd5e1,inset_0_1px_0_#ffffff] hover:text-slate-900 active:translate-y-[1.5px] transition-all"
          >
            {collapsed ? (
              <ChevronLeft className="h-4 w-4" />
            ) : (
              <ChevronRight className="h-4 w-4" />
            )}
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-5">
          <div className="space-y-2">
            {!collapsed && (
              <p className="px-2 pb-0.5 text-[11px] font-bold text-slate-500">
                التشغيل المباشر
              </p>
            )}
            {renderGroup(controlRoomItems)}
          </div>

          <div className="border-t border-slate-200/80 pt-4 space-y-2">
            {!collapsed && (
              <p className="px-2 pb-0.5 text-[11px] font-bold text-slate-500">
                الإدارة والتخزين
              </p>
            )}
            {renderGroup(managementItems)}
          </div>
        </nav>
      </aside>
    </>
  );
}
