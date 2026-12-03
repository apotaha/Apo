import { useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Bot,
  Columns2,
  Eye,
  EyeOff,
  Maximize2,
  MessageCircle,
  Minimize2,
  Pause,
  Play,
  Plus,
  X,
} from 'lucide-react';
import type {
  AgentActionEvent,
  AgentTask,
  EngineConnectionStatus,
  SpecializedAgent,
  WhatsAppConfig,
  WindowLayoutState,
  WorkspaceWindowId,
} from '../../types/workspace';
import { AgentStatusLabel, TaskStatusLabel } from '../common/TaskStatusLabel';
import { LiveBrowserWindow } from './LiveBrowserWindow';
import { AgentEventsPanel } from './AgentEventsPanel';
import { ExecutionTrackerPanel } from './ExecutionTrackerPanel';
import { TerminalPane } from './TerminalPane';
import { ProjectFilesWindow } from './ProjectFilesWindow';
import { CodeDiffPane } from './CodeDiffPane';
import { ResultPreviewWindow } from './ResultPreviewWindow';

interface ControlRoomWorkspaceProps {
  tasks: AgentTask[];
  agents: SpecializedAgent[];
  openTaskIds: string[];
  activeTaskId: string;
  engineStatus: EngineConnectionStatus;
  demoPlaying: boolean;
  onSelectTaskWindow: (taskId: string) => void;
  onCloseTaskWindow: (taskId: string) => void;
  onOpenNewTaskModal: () => void;
  onToggleTaskPause: (taskId: string) => void;
  onToggleDemoMode: (enable: boolean) => void;
  onToggleDemoPlay: () => void;
  onResetDemo: () => void;
  onStepDemo: () => void;
  onBrowserNav: (taskId: string, action: 'back' | 'forward' | 'refresh') => void;
  onSelectBrowserTab: (taskId: string, tabId: string) => void;
  onCloseBrowserTab: (taskId: string, tabId: string) => void;
  onOpenNewBrowserTab: (taskId: string) => void;
  onSendTerminalCommand: (taskId: string, command: string) => void;
  onClearTerminalLogs: (taskId: string) => void;
  onOpenSettings: () => void;
  onOpenCodeTab: () => void;
  onSelectAgent: (agent: SpecializedAgent) => void;
  whatsAppConfig: WhatsAppConfig;
  onDispatchWhatsAppReport: (task: AgentTask, summary?: string) => Promise<void>;
}

const DEFAULT_WINDOWS: WindowLayoutState[] = [
  { id: 'browser', title: 'المتصفح المباشر', visible: true, minimized: false, span: '2', order: 1, heightPx: 560 },
  { id: 'execution', title: 'متابعة التنفيذ', visible: true, minimized: false, span: '1', order: 2, heightPx: 560 },
  { id: 'events', title: 'سجل التنفيذ والأحداث', visible: true, minimized: false, span: '1', order: 3, heightPx: 400 },
  { id: 'terminal', title: 'الطرفية وسجل الأوامر', visible: true, minimized: false, span: '1', order: 4, heightPx: 380 },
  { id: 'agents', title: 'مراقبة الوكلاء', visible: true, minimized: false, span: '1', order: 5, heightPx: 380 },
  { id: 'files', title: 'ملفات المشروع', visible: false, minimized: false, span: '1', order: 6, heightPx: 380 },
  { id: 'code', title: 'محرر الأكواد', visible: false, minimized: false, span: '2', order: 7, heightPx: 400 },
  { id: 'preview', title: 'معاينة المشروع الناتج', visible: false, minimized: false, span: '1', order: 8, heightPx: 340 },
];

export function ControlRoomWorkspace({
  tasks,
  agents,
  openTaskIds,
  activeTaskId,
  engineStatus,
  demoPlaying,
  onSelectTaskWindow,
  onCloseTaskWindow,
  onOpenNewTaskModal,
  onToggleTaskPause,
  onToggleDemoMode,
  onToggleDemoPlay,
  onResetDemo,
  onStepDemo,
  onBrowserNav,
  onSelectBrowserTab,
  onCloseBrowserTab,
  onOpenNewBrowserTab,
  onSendTerminalCommand,
  onClearTerminalLogs,
  onOpenSettings,
  onOpenCodeTab,
  onSelectAgent,
  whatsAppConfig,
  onDispatchWhatsAppReport,
}: ControlRoomWorkspaceProps) {
  const [splitTasksMode, setSplitTasksMode] = useState(false);
  const [windows, setWindows] = useState<WindowLayoutState[]>(DEFAULT_WINDOWS);
  const [draggedWindowId, setDraggedWindowId] = useState<WorkspaceWindowId | null>(null);
  const [mobilePanel, setMobilePanel] = useState<WorkspaceWindowId>('browser');
  const [dispatchingWa, setDispatchingWa] = useState(false);

  const openTasks = openTaskIds
    .map((id) => tasks.find((t) => t.id === id))
    .filter((t): t is AgentTask => Boolean(t));

  const activeTask = openTasks.find((t) => t.id === activeTaskId) ?? openTasks[0] ?? tasks[0];
  const sortedWindows = [...windows].sort((a, b) => a.order - b.order);

  const toggleWindowVisible = (id: WorkspaceWindowId) => {
    setWindows((prev) =>
      prev.map((w) => (w.id === id ? { ...w, visible: !w.visible, minimized: false } : w))
    );
  };

  const toggleWindowMinimized = (id: WorkspaceWindowId) => {
    setWindows((prev) =>
      prev.map((w) => (w.id === id ? { ...w, minimized: !w.minimized } : w))
    );
  };

  const cycleWindowSpan = (id: WorkspaceWindowId) => {
    setWindows((prev) =>
      prev.map((w) => {
        if (w.id !== id) return w;
        const nextSpan: WindowLayoutState['span'] =
          w.span === '1' ? '2' : w.span === '2' ? 'full' : '1';
        return { ...w, span: nextSpan };
      })
    );
  };

  const moveWindowOrder = (id: WorkspaceWindowId, direction: 'up' | 'down') => {
    setWindows((prev) => {
      const ordered = [...prev].sort((a, b) => a.order - b.order);
      const idx = ordered.findIndex((w) => w.id === id);
      const swapIdx = direction === 'up' ? idx - 1 : idx + 1;
      if (idx < 0 || swapIdx < 0 || swapIdx >= ordered.length) return prev;
      const tempOrder = ordered[idx].order;
      ordered[idx] = { ...ordered[idx], order: ordered[swapIdx].order };
      ordered[swapIdx] = { ...ordered[swapIdx], order: tempOrder };
      return ordered;
    });
  };

  const handleDropReorder = (targetId: WorkspaceWindowId) => {
    if (!draggedWindowId || draggedWindowId === targetId) return;
    setWindows((prev) => {
      const source = prev.find((w) => w.id === draggedWindowId);
      const target = prev.find((w) => w.id === targetId);
      if (!source || !target) return prev;
      return prev.map((w) => {
        if (w.id === source.id) return { ...w, order: target.order };
        if (w.id === target.id) return { ...w, order: source.order };
        return w;
      });
    });
    setDraggedWindowId(null);
  };

  const spanClasses = (span: WindowLayoutState['span']) => {
    switch (span) {
      case 'full':
        return 'lg:col-span-12';
      case '2':
        return 'lg:col-span-8';
      case '1':
        return 'lg:col-span-4';
    }
  };

  const renderWindowBody = (win: WindowLayoutState, task: AgentTask) => {
    switch (win.id) {
      case 'browser':
        return (
          <LiveBrowserWindow
            taskTitle={task.title}
            session={task.browserSession}
            engineStatus={engineStatus}
            demoPlaying={demoPlaying}
            onToggleDemoMode={onToggleDemoMode}
            onToggleDemoPlay={onToggleDemoPlay}
            onResetDemo={onResetDemo}
            onStepDemo={onStepDemo}
            onNavigateControl={(action) => onBrowserNav(task.id, action)}
            onSelectTab={(tabId) => onSelectBrowserTab(task.id, tabId)}
            onCloseTab={(tabId) => onCloseBrowserTab(task.id, tabId)}
            onOpenNewTab={() => onOpenNewBrowserTab(task.id)}
            onOpenSettings={onOpenSettings}
          />
        );
      case 'execution':
        return <ExecutionTrackerPanel task={task} onOpenCodeFile={onOpenCodeTab} />;
      case 'events':
        return (
          <AgentEventsPanel
            events={task.browserSession.actionEvents}
            isDemoMode={engineStatus === 'demo_simulation'}
            onFocusEventCoords={(_ev: AgentActionEvent) => {
              setWindows((prev) =>
                prev.map((w) => (w.id === 'browser' ? { ...w, visible: true, minimized: false } : w))
              );
            }}
          />
        );
      case 'terminal':
        return (
          <TerminalPane
            taskId={task.id}
            logs={task.terminalLogs}
            onSendCommand={onSendTerminalCommand}
            onClearLogs={onClearTerminalLogs}
          />
        );
      case 'files':
        return (
          <ProjectFilesWindow
            projectName={task.projectName}
            fileTree={task.fileTree}
            onSelectFile={() => onOpenCodeTab()}
          />
        );
      case 'code':
        return <CodeDiffPane files={task.codeChanges} />;
      case 'preview':
        return (
          <ResultPreviewWindow
            task={task}
            onFocusBrowser={() =>
              setWindows((prev) =>
                prev.map((w) => (w.id === 'browser' ? { ...w, visible: true, minimized: false } : w))
              )
            }
          />
        );
      case 'agents':
        return (
          <div className="glass-panel rounded-2xl overflow-hidden flex flex-col h-full">
            <div className="flex items-center justify-between border-b border-slate-200/80 px-4 py-3 bg-sky-50/60">
              <div className="flex items-center gap-2">
                <Bot className="h-4 w-4 text-blue-600" aria-hidden="true" />
                <h3 className="text-sm font-semibold text-slate-900">مراقبة الوكلاء</h3>
              </div>
              <span className="font-mono tabular-nums text-xs text-slate-500">
                {agents.length} وكيل
              </span>
            </div>
            <div className="p-3 space-y-2 max-h-[340px] overflow-y-auto">
              {agents.map((ag) => (
                <button
                  key={ag.id}
                  type="button"
                  onClick={() => onSelectAgent(ag)}
                  className="w-full rounded-xl border border-slate-200/80 bg-white px-3 py-2.5 text-right hover:bg-blue-50/50 transition-colors flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-slate-900 text-right truncate">
                      {ag.name}
                    </p>
                    <p className="text-[11px] text-slate-500 truncate">{ag.currentTaskTitle}</p>
                  </div>
                  <AgentStatusLabel status={ag.status} />
                </button>
              ))}
            </div>
          </div>
        );
    }
  };

  if (!activeTask) {
    return (
      <div className="glass-panel rounded-2xl p-10 text-center space-y-4">
        <p className="text-base font-semibold text-slate-900">لا توجد نوافذ مهام مفتوحة</p>
        <button
          type="button"
          onClick={onOpenNewTaskModal}
          className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-blue-600 px-5 py-2.5 text-sm font-semibold text-white"
        >
          <Plus className="h-4 w-4" />
          <span>إنشاء مهمة جديدة</span>
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Compact Multi-Task Switcher & Mode Controls */}
      <div className="glass-panel rounded-2xl p-2 flex flex-col lg:flex-row lg:items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5 lg:pb-0">
          {openTasks.map((t) => {
            const isActive = t.id === activeTask.id && !splitTasksMode;
            return (
              <div
                key={t.id}
                className={`flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] transition-colors shrink-0 ${
                  isActive
                    ? 'border-blue-300 bg-blue-50 text-blue-700 font-semibold'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                <button
                  type="button"
                  onClick={() => {
                    onSelectTaskWindow(t.id);
                    setSplitTasksMode(false);
                  }}
                  className="max-w-[145px] truncate text-right"
                >
                  {t.title}
                </button>
                {openTasks.length > 1 && (
                  <button
                    type="button"
                    onClick={() => onCloseTaskWindow(t.id)}
                    aria-label={`إغلاق ${t.title}`}
                    className="rounded p-0.5 text-slate-400 hover:bg-red-50 hover:text-red-600"
                  >
                    <X className="h-3 w-3" />
                  </button>
                )}
              </div>
            );
          })}

          <button
            type="button"
            onClick={onOpenNewTaskModal}
            className="inline-flex h-7 items-center gap-1 rounded-lg border border-dashed border-blue-300 px-2.5 text-[11px] font-medium text-blue-700 hover:bg-blue-50 shrink-0"
          >
            <Plus className="h-3 w-3" />
            <span>نافذة مهمة</span>
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
          {openTasks.length > 1 && (
            <button
              type="button"
              onClick={() => setSplitTasksMode((v) => !v)}
              className={`inline-flex h-7 items-center gap-1 rounded-lg border px-2.5 text-[11px] font-semibold transition-colors whitespace-nowrap ${
                splitTasksMode
                  ? 'border-blue-300 bg-blue-600 text-white'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              <Columns2 className="h-3 w-3" />
              <span>{splitTasksMode ? 'إلغاء تقسيم المهام' : `تقسيم الشاشة (${openTasks.length})`}</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => onToggleDemoMode(engineStatus !== 'demo_simulation')}
            className={`inline-flex h-7 items-center gap-1 rounded-lg border px-2.5 text-[11px] font-semibold transition-colors whitespace-nowrap ${
              engineStatus === 'demo_simulation'
                ? 'border-amber-300 bg-amber-400 text-slate-950'
                : 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
            }`}
          >
            <span>
              {engineStatus === 'demo_simulation' ? 'إيقاف المحاكاة التجريبية' : 'تشغيل المحاكاة التجريبية'}
            </span>
          </button>

          <button
            type="button"
            disabled={dispatchingWa}
            onClick={async () => {
              setDispatchingWa(true);
              try {
                await onDispatchWhatsAppReport(
                  activeTask,
                  'إرسال الروابط والشرح التفصيلي من غرفة التحكم'
                );
              } finally {
                setDispatchingWa(false);
              }
            }}
            className="inline-flex h-7 items-center gap-1 rounded-lg bg-emerald-600 px-2.5 text-[11px] font-bold text-white hover:bg-emerald-700 disabled:opacity-60 transition-colors whitespace-nowrap shadow-xs"
          >
            <MessageCircle className="h-3 w-3 shrink-0" aria-hidden="true" />
            <span>
              {dispatchingWa
                ? 'جاري الإرسال...'
                : `مزامنة إلى واتساب (${whatsAppConfig.phoneNumber})`}
            </span>
          </button>
        </div>
      </div>

      {/* Desktop Window Dock */}
      {!splitTasksMode && (
        <div className="hidden lg:flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-200/80 bg-white/80 px-2.5 py-1.5 backdrop-blur-md">
          <div className="flex flex-wrap items-center gap-1">
            <span className="text-[10.5px] font-semibold text-slate-500 ml-1">نوافذ غرفة التحكم:</span>
            {sortedWindows.map((win) => (
              <button
                key={win.id}
                type="button"
                onClick={() => toggleWindowVisible(win.id)}
                className={`inline-flex items-center gap-1 rounded-lg px-2 py-0.5 text-[11px] font-medium border transition-colors ${
                  win.visible
                    ? 'bg-blue-50 text-blue-700 border-blue-200'
                    : 'bg-white text-slate-500 border-slate-200 hover:text-slate-900'
                }`}
              >
                {win.visible ? (
                  <Eye className="h-3 w-3 text-emerald-600" />
                ) : (
                  <EyeOff className="h-3 w-3 text-slate-400" />
                )}
                <span>{win.title}</span>
              </button>
            ))}
          </div>

          <span className="text-[11px] text-slate-500">اسحب عنوان أي نافذة لإعادة الترتيب</span>
        </div>
      )}

      {splitTasksMode ? (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
          {openTasks.map((task) => (
            <section key={task.id} className="space-y-3">
              <div className="glass-panel rounded-xl px-4 py-2.5 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <h2 className="text-sm font-semibold text-slate-900 truncate">{task.title}</h2>
                  <p className="text-[11px] text-slate-500 truncate">
                    {task.projectName} · {task.agentName}
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <TaskStatusLabel status={task.status} />
                  <button
                    type="button"
                    onClick={() => onToggleTaskPause(task.id)}
                    aria-label="إيقاف أو استئناف"
                    className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50"
                  >
                    {task.status === 'paused' ? (
                      <Play className="h-3.5 w-3.5 text-emerald-600" />
                    ) : (
                      <Pause className="h-3.5 w-3.5" />
                    )}
                  </button>
                </div>
              </div>

              <LiveBrowserWindow
                taskTitle={task.title}
                session={task.browserSession}
                engineStatus={engineStatus}
                demoPlaying={demoPlaying}
                onToggleDemoMode={onToggleDemoMode}
                onToggleDemoPlay={onToggleDemoPlay}
                onResetDemo={onResetDemo}
                onStepDemo={onStepDemo}
                onNavigateControl={(action) => onBrowserNav(task.id, action)}
                onSelectTab={(tabId) => onSelectBrowserTab(task.id, tabId)}
                onCloseTab={(tabId) => onCloseBrowserTab(task.id, tabId)}
                onOpenNewTab={() => onOpenNewBrowserTab(task.id)}
                onOpenSettings={onOpenSettings}
              />

              <TerminalPane
                taskId={task.id}
                logs={task.terminalLogs}
                onSendCommand={onSendTerminalCommand}
                onClearLogs={onClearTerminalLogs}
              />
            </section>
          ))}
        </div>
      ) : (
        <>
          {/* Mobile Tabbed Switcher */}
          <div className="lg:hidden space-y-3">
            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar rounded-xl border border-slate-200 bg-white p-1 shadow-xs">
              {[
                { id: 'browser', label: 'المتصفح' },
                { id: 'execution', label: 'التنفيذ' },
                { id: 'events', label: 'الأحداث' },
                { id: 'terminal', label: 'الطرفية' },
                { id: 'agents', label: 'الوكلاء' },
                { id: 'files', label: 'الملفات' },
                { id: 'code', label: 'الأكواد' },
                { id: 'preview', label: 'المعاينة' },
              ].map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setMobilePanel(tab.id as WorkspaceWindowId)}
                  className={`min-h-[40px] shrink-0 rounded-lg px-3.5 py-1.5 text-xs font-semibold whitespace-nowrap transition-colors ${
                    mobilePanel === tab.id
                      ? 'bg-gradient-to-l from-blue-600 to-emerald-500 text-white shadow-xs'
                      : 'text-slate-600 active:bg-slate-100'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {renderWindowBody(
              windows.find((w) => w.id === mobilePanel) ?? windows[0],
              activeTask
            )}
          </div>

          {/* Desktop Multi-Window Control Room Grid */}
          <div className="hidden lg:grid grid-cols-12 gap-4 items-start">
            {sortedWindows
              .filter((w) => w.visible)
              .map((win) => (
                <div
                  key={win.id}
                  draggable
                  onDragStart={() => setDraggedWindowId(win.id)}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={() => handleDropReorder(win.id)}
                  className={`${spanClasses(win.span)} flex flex-col gap-1.5`}
                >
                  <div className="flex items-center justify-between gap-2 px-2 text-[11px] text-slate-500 cursor-grab active:cursor-grabbing">
                    <span className="font-semibold text-slate-700">{win.title}</span>

                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => moveWindowOrder(win.id, 'up')}
                        title="تقديم النافذة"
                        className="rounded p-1 hover:bg-white hover:text-blue-600"
                      >
                        <ArrowUp className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => moveWindowOrder(win.id, 'down')}
                        title="تأخير النافذة"
                        className="rounded p-1 hover:bg-white hover:text-blue-600"
                      >
                        <ArrowDown className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => cycleWindowSpan(win.id)}
                        title="تغيير عرض النافذة"
                        className="rounded px-1.5 py-0.5 hover:bg-white hover:text-blue-600 font-mono"
                      >
                        {win.span === '1' ? '1/3' : win.span === '2' ? '2/3' : 'كامل'}
                      </button>
                      <button
                        type="button"
                        onClick={() => toggleWindowMinimized(win.id)}
                        title={win.minimized ? 'توسيع' : 'تصغير'}
                        className="rounded p-1 hover:bg-white hover:text-blue-600"
                      >
                        {win.minimized ? (
                          <Maximize2 className="h-3 w-3" />
                        ) : (
                          <Minimize2 className="h-3 w-3" />
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => toggleWindowVisible(win.id)}
                        title="إخفاء النافذة"
                        className="rounded p-1 hover:bg-red-50 hover:text-red-600"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </div>
                  </div>

                  {!win.minimized && (
                    <div
                      className="resize-y overflow-auto rounded-2xl"
                      style={{ minHeight: win.id === 'browser' ? '520px' : '240px' }}
                    >
                      {renderWindowBody(win, activeTask)}
                    </div>
                  )}
                </div>
              ))}
          </div>
        </>
      )}
    </div>
  );
}
