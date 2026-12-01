import { useState } from 'react';
import {
  Columns2,
  FileCode2,
  Globe,
  Maximize2,
  Pause,
  Play,
  Plus,
  Terminal,
  X,
} from 'lucide-react';
import type { AgentTask, WorkspacePaneTab } from '../../types/workspace';
import { TaskStatusLabel } from '../common/TaskStatusLabel';
import { BrowserViewerPane } from './BrowserViewerPane';
import { TerminalPane } from './TerminalPane';
import { CodeDiffPane } from './CodeDiffPane';

interface MultiWindowWorkspaceProps {
  tasks: AgentTask[];
  openTaskIds: string[];
  activeTaskId: string;
  onSelectTaskWindow: (taskId: string) => void;
  onCloseTaskWindow: (taskId: string) => void;
  onOpenTaskPicker: () => void;
  onToggleTaskPause: (taskId: string) => void;
  onSendTerminalCommand: (taskId: string, command: string) => void;
  onClearTerminalLogs: (taskId: string) => void;
  onRefreshBrowserPreview: (taskId: string) => void;
}

export function MultiWindowWorkspace({
  tasks,
  openTaskIds,
  activeTaskId,
  onSelectTaskWindow,
  onCloseTaskWindow,
  onOpenTaskPicker,
  onToggleTaskPause,
  onSendTerminalCommand,
  onClearTerminalLogs,
  onRefreshBrowserPreview,
}: MultiWindowWorkspaceProps) {
  const [layoutMode, setLayoutMode] = useState<'focused' | 'multi_grid'>('focused');
  const [paneByTask, setPaneByTask] = useState<Record<string, WorkspacePaneTab>>({});

  const openTasks = openTaskIds
    .map((id) => tasks.find((t) => t.id === id))
    .filter((t): t is AgentTask => Boolean(t));

  const activeTask = openTasks.find((t) => t.id === activeTaskId) ?? openTasks[0];

  const getActivePane = (taskId: string): WorkspacePaneTab =>
    paneByTask[taskId] ?? 'split';

  const setActivePane = (taskId: string, pane: WorkspacePaneTab) => {
    setPaneByTask((prev) => ({ ...prev, [taskId]: pane }));
  };

  if (openTasks.length === 0) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-10 text-center">
        <h2 className="text-base font-semibold text-slate-900">
          لا توجد نوافذ مهام مفتوحة حالياً
        </h2>
        <p className="mt-1.5 text-sm text-slate-500">
          يمكنك فتح عدة مهام في نوافذ مستقلة لمتابعة المتصفح والطرفية والأكواد لكل مهمة على حدة.
        </p>
        <button
          type="button"
          onClick={onOpenTaskPicker}
          className="mt-5 inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700"
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          <span>إنشاء أو فتح مهمة</span>
        </button>
      </div>
    );
  }

  const renderTaskWindow = (task: AgentTask, compact = false) => {
    const activePane = getActivePane(task.id);
    const paneTabs: Array<{ id: WorkspacePaneTab; label: string; icon: typeof Globe }> = [
      { id: 'split', label: 'العرض المتكامل', icon: Columns2 },
      { id: 'browser', label: 'المتصفح المباشر', icon: Globe },
      { id: 'terminal', label: 'الطرفية (Terminal)', icon: Terminal },
      { id: 'code', label: 'الأكواد والتعديلات', icon: FileCode2 },
    ];

    return (
      <article
        key={task.id}
        className="rounded-xl border border-slate-200 bg-white overflow-hidden"
      >
        {/* Window Title & Controls */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 border-b border-slate-200 bg-[#F8FAFC] px-4 py-3">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2.5">
              <h2 className="text-sm sm:text-base font-semibold text-slate-900 truncate">
                {task.title}
              </h2>
              <TaskStatusLabel status={task.status} />
            </div>
            <div className="flex flex-wrap items-center gap-x-2 text-xs text-slate-500">
              <span>{task.projectName}</span>
              <span aria-hidden="true">·</span>
              <span>{task.agentName}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">التقدم: {task.progress}%</span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {task.status !== 'completed' && (
              <button
                type="button"
                onClick={() => onToggleTaskPause(task.id)}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                {task.status === 'paused' ? (
                  <>
                    <Play className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
                    <span>استئناف</span>
                  </>
                ) : (
                  <>
                    <Pause className="h-3.5 w-3.5 text-slate-600" aria-hidden="true" />
                    <span>إيقاف مؤقت</span>
                  </>
                )}
              </button>
            )}

            {compact && (
              <button
                type="button"
                onClick={() => {
                  onSelectTaskWindow(task.id);
                  setLayoutMode('focused');
                }}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>تكبير</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => onCloseTaskWindow(task.id)}
              aria-label={`إغلاق نافذة ${task.title}`}
              className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-500 hover:bg-slate-100 hover:text-slate-900"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Arabic Command Context Bar */}
        <div className="border-b border-slate-200 bg-white px-4 py-2.5 text-xs sm:text-sm text-slate-700">
          <span className="font-medium text-slate-900">الأمر العربي: </span>
          <span>{task.arabicPrompt}</span>
        </div>

        {/* Sub-pane Tabs inside this isolated window */}
        <div className="border-b border-slate-200 bg-white px-4 py-2 overflow-x-auto">
          <div className="flex items-center gap-1.5 min-w-max">
            {paneTabs.map((tab) => {
              const Icon = tab.icon;
              const isActive = activePane === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActivePane(task.id, tab.id)}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
                    isActive
                      ? 'bg-blue-600 text-white'
                      : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Pane Viewport */}
        <div className="p-4 space-y-4 bg-[#F6F7F9]">
          {(activePane === 'browser' || activePane === 'split') && (
            <BrowserViewerPane
              taskTitle={task.title}
              session={task.browserSession}
              onRefreshPreview={() => onRefreshBrowserPreview(task.id)}
            />
          )}

          {activePane === 'split' ? (
            <div className="grid grid-cols-1 2xl:grid-cols-2 gap-4">
              <TerminalPane
                taskId={task.id}
                logs={task.terminalLogs}
                onSendCommand={onSendTerminalCommand}
                onClearLogs={onClearTerminalLogs}
              />
              <CodeDiffPane files={task.codeChanges} />
            </div>
          ) : (
            <>
              {activePane === 'terminal' && (
                <TerminalPane
                  taskId={task.id}
                  logs={task.terminalLogs}
                  onSendCommand={onSendTerminalCommand}
                  onClearLogs={onClearTerminalLogs}
                />
              )}
              {activePane === 'code' && <CodeDiffPane files={task.codeChanges} />}
            </>
          )}
        </div>
      </article>
    );
  };

  return (
    <div className="space-y-4">
      {/* Multi-Window Switcher Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-2.5">
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1 sm:pb-0">
          {openTasks.map((task) => {
            const isActive = activeTask?.id === task.id && layoutMode === 'focused';
            return (
              <div
                key={task.id}
                className={`flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs transition-colors shrink-0 ${
                  isActive
                    ? 'border-blue-300 bg-blue-50 text-blue-700 font-semibold'
                    : 'border-slate-200 bg-[#F8FAFC] text-slate-700 hover:bg-slate-100'
                }`}
              >
                <button
                  type="button"
                  onClick={() => {
                    onSelectTaskWindow(task.id);
                    setLayoutMode('focused');
                  }}
                  className="max-w-[170px] truncate text-right"
                >
                  {task.title}
                </button>
                <button
                  type="button"
                  onClick={() => onCloseTaskWindow(task.id)}
                  aria-label={`إغلاق تبويب ${task.title}`}
                  className="mr-1 rounded p-0.5 text-slate-400 hover:bg-slate-200 hover:text-slate-900"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            );
          })}

          <button
            type="button"
            onClick={onOpenTaskPicker}
            className="inline-flex h-8 items-center gap-1 rounded-lg border border-dashed border-slate-300 px-2.5 text-xs font-medium text-slate-600 hover:border-slate-400 hover:text-slate-900 shrink-0"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            <span>نافذة جديدة</span>
          </button>
        </div>

        {/* Toggle Focused Window vs Side-by-side Multi-Window View */}
        {openTasks.length > 1 && (
          <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1 self-end sm:self-auto shrink-0">
            <button
              type="button"
              onClick={() => setLayoutMode('focused')}
              className={`rounded-md px-3 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                layoutMode === 'focused'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              نافذة مركّزة
            </button>
            <button
              type="button"
              onClick={() => setLayoutMode('multi_grid')}
              className={`rounded-md px-3 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                layoutMode === 'multi_grid'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              عرض النوافذ معاً ({openTasks.length})
            </button>
          </div>
        )}
      </div>

      {/* Render either Focused Window or Multi-Window Grid */}
      {layoutMode === 'focused' && activeTask ? (
        renderTaskWindow(activeTask, false)
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
          {openTasks.map((task) => renderTaskWindow(task, true))}
        </div>
      )}
    </div>
  );
}
