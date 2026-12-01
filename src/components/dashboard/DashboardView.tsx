import { useMemo, useState } from 'react';
import {
  ArrowUpLeft,
  CalendarClock,
  FolderOpen,
  Plus,
  Search,
} from 'lucide-react';
import type { AgentTask, TaskStatus } from '../../types/workspace';
import { TaskStatusLabel } from '../common/TaskStatusLabel';

interface DashboardViewProps {
  tasks: AgentTask[];
  openTaskIds: string[];
  onOpenTaskWindow: (taskId: string) => void;
  onOpenNewTaskModal: () => void;
  onNavigateToSection: (section: 'schedule' | 'artifacts' | 'settings') => void;
}

type FilterOption = 'all' | TaskStatus;

export function DashboardView({
  tasks,
  openTaskIds,
  onOpenTaskWindow,
  onOpenNewTaskModal,
  onNavigateToSection,
}: DashboardViewProps) {
  const [filter, setFilter] = useState<FilterOption>('all');
  const [searchQuery, setSearchQuery] = useState('');

  const counts = useMemo(() => {
    return {
      total: tasks.length,
      active: tasks.filter((t) => t.status === 'active').length,
      completed: tasks.filter((t) => t.status === 'completed').length,
      scheduled: tasks.filter((t) => t.status === 'scheduled').length,
    };
  }, [tasks]);

  const filteredTasks = useMemo(() => {
    return tasks.filter((task) => {
      const matchesStatus = filter === 'all' ? true : task.status === filter;
      const q = searchQuery.trim().toLowerCase();
      const matchesQuery =
        q.length === 0 ||
        task.title.toLowerCase().includes(q) ||
        task.arabicPrompt.toLowerCase().includes(q) ||
        task.projectName.toLowerCase().includes(q) ||
        task.agentName.toLowerCase().includes(q);
      return matchesStatus && matchesQuery;
    });
  }, [tasks, filter, searchQuery]);

  const filterTabs: Array<{ id: FilterOption; label: string; count: number }> = [
    { id: 'all', label: 'الكل', count: counts.total },
    { id: 'active', label: 'النشطة', count: counts.active },
    { id: 'completed', label: 'المكتملة', count: counts.completed },
    { id: 'scheduled', label: 'المجدولة', count: counts.scheduled },
  ];

  return (
    <div className="space-y-6">
      <section aria-label="ملخص المهام" className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="glass-panel rounded-2xl p-4 sm:p-5 border-blue-200/80 bg-gradient-to-br from-blue-50/70 to-white">
          <p className="text-xs font-semibold text-blue-800">إجمالي المهام</p>
          <p className="mt-2 text-2xl sm:text-3xl font-bold text-blue-600 font-mono tabular-nums">
            {counts.total}
          </p>
        </div>

        <div className="glass-panel rounded-2xl p-4 sm:p-5 border-emerald-200/80 bg-gradient-to-br from-emerald-50/70 to-white">
          <p className="text-xs font-semibold text-emerald-800">المهام النشطة</p>
          <p className="mt-2 text-2xl sm:text-3xl font-bold text-emerald-600 font-mono tabular-nums">
            {counts.active}
          </p>
        </div>

        <div className="glass-panel rounded-2xl p-4 sm:p-5 border-sky-200/80 bg-gradient-to-br from-sky-50/70 to-white">
          <p className="text-xs font-semibold text-sky-800">المهام المكتملة</p>
          <p className="mt-2 text-2xl sm:text-3xl font-bold text-sky-600 font-mono tabular-nums">
            {counts.completed}
          </p>
        </div>

        <div className="glass-panel rounded-2xl p-4 sm:p-5 border-amber-200/80 bg-gradient-to-br from-amber-50/70 to-white">
          <p className="text-xs font-semibold text-amber-800">المهام المجدولة</p>
          <p className="mt-2 text-2xl sm:text-3xl font-bold text-amber-600 font-mono tabular-nums">
            {counts.scheduled}
          </p>
          <button
            type="button"
            onClick={() => onNavigateToSection('schedule')}
            className="mt-1 inline-flex items-center gap-1 text-xs font-medium text-amber-700 hover:underline"
          >
            <CalendarClock className="h-3.5 w-3.5" aria-hidden="true" />
            <span>عرض الجدول</span>
          </button>
        </div>
      </section>

      <section className="glass-panel rounded-2xl overflow-hidden">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-slate-200/80 p-4 sm:p-5 bg-gradient-to-l from-blue-50/40 via-white to-emerald-50/40">
          <div>
            <h1 className="text-lg font-bold text-slate-900">سجل المهام والتنفيذ</h1>
            <p className="mt-0.5 text-xs sm:text-sm text-slate-600">
              افتح أي مهمة في غرفة التحكم لمتابعة المتصفح والطرفية.
            </p>
          </div>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
            <div className="relative">
              <Search
                className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
                aria-hidden="true"
              />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="ابحث باسم المهمة أو المشروع..."
                className="h-10 w-full sm:w-64 rounded-xl border border-slate-200 bg-white pr-9 pl-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none"
              />
            </div>

            <div className="flex items-center gap-1 rounded-xl border border-slate-200 bg-slate-100/80 p-1 overflow-x-auto no-scrollbar">
              {filterTabs.map((tab) => {
                const active = filter === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setFilter(tab.id)}
                    className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                      active
                        ? 'bg-blue-600 text-white shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <span>{tab.label}</span>
                    <span
                      className={`font-mono tabular-nums text-[11px] ${
                        active ? 'text-blue-100' : 'text-slate-500'
                      }`}
                    >
                      {tab.count}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {filteredTasks.length === 0 ? (
          <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
            <FolderOpen className="h-8 w-8 text-blue-500" aria-hidden="true" />
            <h2 className="mt-3 text-base font-bold text-slate-900">لا توجد مهام مطابقة</h2>
            <button
              type="button"
              onClick={onOpenNewTaskModal}
              className="mt-5 inline-flex items-center gap-2 rounded-xl bg-gradient-to-l from-blue-600 to-emerald-500 px-4 py-2 text-sm font-semibold text-white hover:opacity-95"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span>إنشاء مهمة جديدة</span>
            </button>
          </div>
        ) : (
          <div className="divide-y divide-slate-200/80">
            {filteredTasks.map((task) => {
              const isOpenInWorkspace = openTaskIds.includes(task.id);
              return (
                <div
                  key={task.id}
                  className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 p-4 sm:p-5 hover:bg-blue-50/30 transition-colors"
                >
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                      <h2 className="text-sm sm:text-base font-bold text-slate-900">
                        {task.title}
                      </h2>
                      <TaskStatusLabel status={task.status} />
                    </div>

                    <p className="text-xs sm:text-sm text-slate-600 line-clamp-2">
                      {task.arabicPrompt}
                    </p>

                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500">
                      <span>{task.projectName}</span>
                      <span aria-hidden="true">·</span>
                      <span>{task.agentName}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums" dir="ltr">
                        {task.updatedAt}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center justify-between lg:justify-end gap-4 shrink-0 pt-2 lg:pt-0 border-t border-slate-100 lg:border-t-0">
                    <div className="w-32 sm:w-40">
                      <div className="flex items-center justify-between text-xs text-slate-600 mb-1">
                        <span>التقدم</span>
                        <span className="font-mono tabular-nums font-bold text-emerald-700">
                          {task.progress}%
                        </span>
                      </div>
                      <div className="h-2 w-full overflow-hidden rounded-full bg-slate-200">
                        <div
                          className="h-full rounded-full bg-gradient-to-l from-emerald-500 to-blue-600"
                          style={{ width: `${task.progress}%` }}
                        />
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => onOpenTaskWindow(task.id)}
                      className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-blue-200 bg-blue-50 px-3.5 py-2 text-xs font-semibold text-blue-700 hover:bg-blue-100 whitespace-nowrap shrink-0"
                    >
                      <span>{isOpenInWorkspace ? 'عرض في Workspace' : 'فتح في نافذة'}</span>
                      <ArrowUpLeft className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
