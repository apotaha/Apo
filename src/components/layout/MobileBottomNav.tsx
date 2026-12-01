import { Activity, Bot, GitBranch, Globe, LayoutGrid } from 'lucide-react';
import type { NavSectionId } from '../../types/workspace';

interface MobileBottomNavProps {
  activeSection: NavSectionId;
  onSelectSection: (section: NavSectionId) => void;
}

export function MobileBottomNav({
  activeSection,
  onSelectSection,
}: MobileBottomNavProps) {
  const items: Array<{
    id: NavSectionId;
    label: string;
    title: string;
    icon: typeof LayoutGrid;
    active3dClass: string;
    pressed3dClass: string;
    activeGlowClass: string;
    activeLabel: string;
    idle3dClass: string;
  }> = [
    {
      id: 'workspace',
      label: 'التحكم',
      title: 'غرفة التحكم',
      icon: LayoutGrid,
      active3dClass:
        'bg-gradient-to-b from-blue-400 via-blue-600 to-blue-700 text-white shadow-[0_8px_18px_-3px_rgba(37,99,235,0.6),0_4px_0_0_#1e40af,inset_0_1.5px_1px_rgba(255,255,255,0.55)]',
      pressed3dClass:
        'group-active:bg-gradient-to-b group-active:from-blue-400 group-active:via-blue-600 group-active:to-blue-700 group-active:text-white group-active:border-white/40',
      activeGlowClass: 'bg-blue-500',
      activeLabel: 'text-blue-700 font-black',
      idle3dClass:
        'bg-gradient-to-b from-white to-slate-100 text-blue-600 shadow-[0_3px_0_0_#cbd5e1,0_4px_8px_rgba(15,23,42,0.08),inset_0_1px_0_#ffffff]',
    },
    {
      id: 'browser',
      label: 'المتصفح',
      title: 'المتصفح المباشر',
      icon: Globe,
      active3dClass:
        'bg-gradient-to-b from-emerald-400 via-emerald-500 to-teal-700 text-white shadow-[0_8px_18px_-3px_rgba(16,185,129,0.6),0_4px_0_0_#065f46,inset_0_1.5px_1px_rgba(255,255,255,0.55)]',
      pressed3dClass:
        'group-active:bg-gradient-to-b group-active:from-emerald-400 group-active:via-emerald-500 group-active:to-teal-700 group-active:text-white group-active:border-white/40',
      activeGlowClass: 'bg-emerald-500',
      activeLabel: 'text-emerald-700 font-black',
      idle3dClass:
        'bg-gradient-to-b from-white to-slate-100 text-emerald-600 shadow-[0_3px_0_0_#cbd5e1,0_4px_8px_rgba(15,23,42,0.08),inset_0_1px_0_#ffffff]',
    },
    {
      id: 'stages',
      label: 'المراحل',
      title: 'مراحل النماذج',
      icon: GitBranch,
      active3dClass:
        'bg-gradient-to-b from-amber-300 via-amber-400 to-orange-500 text-slate-950 shadow-[0_8px_18px_-3px_rgba(245,158,11,0.6),0_4px_0_0_#b45309,inset_0_1.5px_1px_rgba(255,255,255,0.75)]',
      pressed3dClass:
        'group-active:bg-gradient-to-b group-active:from-amber-300 group-active:via-amber-400 group-active:to-orange-500 group-active:text-slate-950 group-active:border-white/40',
      activeGlowClass: 'bg-amber-500',
      activeLabel: 'text-amber-700 font-black',
      idle3dClass:
        'bg-gradient-to-b from-white to-slate-100 text-amber-600 shadow-[0_3px_0_0_#cbd5e1,0_4px_8px_rgba(15,23,42,0.08),inset_0_1px_0_#ffffff]',
    },
    {
      id: 'agents',
      label: 'الوكلاء',
      title: 'فريق الوكلاء',
      icon: Bot,
      active3dClass:
        'bg-gradient-to-b from-sky-400 via-cyan-500 to-sky-700 text-white shadow-[0_8px_18px_-3px_rgba(14,165,233,0.6),0_4px_0_0_#0369a1,inset_0_1.5px_1px_rgba(255,255,255,0.55)]',
      pressed3dClass:
        'group-active:bg-gradient-to-b group-active:from-sky-400 group-active:via-cyan-500 group-active:to-sky-700 group-active:text-white group-active:border-white/40',
      activeGlowClass: 'bg-sky-500',
      activeLabel: 'text-sky-700 font-black',
      idle3dClass:
        'bg-gradient-to-b from-white to-slate-100 text-sky-600 shadow-[0_3px_0_0_#cbd5e1,0_4px_8px_rgba(15,23,42,0.08),inset_0_1px_0_#ffffff]',
    },
    {
      id: 'live_ops',
      label: 'العمليات',
      title: 'عمليات تيليجرام والمهام الحية',
      icon: Activity,
      active3dClass:
        'bg-gradient-to-b from-[#ff5c8a] via-[#ee265b] to-[#be123c] text-white shadow-[0_8px_18px_-3px_rgba(238,38,91,0.62),0_4px_0_0_#9f1239,inset_0_1.5px_1px_rgba(255,255,255,0.6)]',
      pressed3dClass:
        'group-active:bg-gradient-to-b group-active:from-[#ff5c8a] group-active:via-[#ee265b] group-active:to-[#be123c] group-active:text-white group-active:border-white/40',
      activeGlowClass: 'bg-[#ee265b]',
      activeLabel: 'text-[#be123c] font-black',
      idle3dClass:
        'bg-gradient-to-b from-white to-slate-100 text-[#ee265b] shadow-[0_3px_0_0_#cbd5e1,0_4px_8px_rgba(15,23,42,0.08),inset_0_1px_0_#ffffff]',
    },
  ];

  return (
    <nav
      data-mobile-bottom-nav="true"
      aria-label="التنقل السريع للهاتف"
      className="fixed bottom-0 inset-x-0 z-30 p-0 pointer-events-none lg:hidden"
    >
      <div
        className="pointer-events-auto relative mx-auto w-full max-w-lg rounded-t-[24px] rounded-b-none border border-b-0 border-white/95 bg-gradient-to-b from-white via-[#f8faff] to-[#e8effa] backdrop-blur-2xl shadow-[0_-14px_34px_-10px_rgba(37,99,235,0.22),0_-3px_0_0_rgba(203,213,225,0.72),inset_0_2px_1px_rgba(255,255,255,0.98)] pt-1.5 pb-[max(2px,env(safe-area-inset-bottom))]"
        style={{ perspective: '1000px' }}
      >
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-6 top-[2px] h-[2px] rounded-full bg-gradient-to-r from-transparent via-white to-transparent opacity-90"
        />
        <div className="grid grid-cols-5 h-[46px] items-end px-2 gap-1">
          {items.map((item) => {
            const Icon = item.icon;
            const isActive =
              activeSection === item.id ||
              (item.id === 'live_ops' && activeSection === 'terminal');
            return (
              <button
                key={item.id}
                type="button"
                title={item.title}
                aria-label={item.label}
                onClick={() => onSelectSection(item.id)}
                aria-current={isActive ? 'page' : undefined}
                className="group relative flex flex-col items-center justify-end gap-[3px] min-h-[44px] rounded-2xl transition-all duration-200 active:translate-y-[2px] focus-visible:outline-2 focus-visible:outline-blue-600"
              >
                <span
                  className={`relative flex h-9 w-12 items-center justify-center rounded-2xl border transition-all duration-200 ${
                    isActive
                      ? `-translate-y-1 scale-[1.05] border-white/40 ${item.active3dClass}`
                      : `border-slate-200/90 ${item.idle3dClass} ${item.pressed3dClass} hover:-translate-y-0.5`
                  }`}
                >
                  {/* Specular 3D top gloss rim */}
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-x-2 top-[2px] h-[2px] rounded-full bg-white/55"
                  />
                  <Icon
                    className="h-[18px] w-[18px] shrink-0 drop-shadow-xs"
                    strokeWidth={isActive ? 2.3 : 1.95}
                    aria-hidden="true"
                  />
                </span>

                <span
                  aria-hidden="true"
                  className={`h-[3px] w-6 rounded-full transition-opacity duration-200 ${
                    isActive ? `${item.activeGlowClass} opacity-100` : 'opacity-0'
                  }`}
                />
              </button>
            );
          })}
        </div>
      </div>
    </nav>
  );
}
