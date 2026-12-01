import { useCallback, useEffect, useState } from 'react';
import {
  Archive,
  ArrowUpLeft,
  Bug,
  CheckCircle2,
  Code2,
  Database,
  Factory,
  FileCode2,
  Folder,
  FolderGit2,
  FolderOpen,
  GitBranch,
  History,
  Package,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Terminal,
  X,
} from 'lucide-react';
import type { AgentTask, ProjectItem } from '../../types/workspace';
import {
  developerOsClient,
  type DevFileSnapshotRecord,
  type DevFileTreeNode,
  type DevKnowledgeItemRecord,
  type DevProjectKind,
  type DevProjectRecord,
  type DevProjectStatus,
  type DevTaskRecord,
} from '../../services/developerOsClient';

interface ProjectsViewProps {
  projects: ProjectItem[];
  tasks: AgentTask[];
  adminToken?: string | null;
  onAddProject: (project: Omit<ProjectItem, 'id' | 'lastWorkedAt' | 'activeTasksCount' | 'isDemo'>) => void;
  onResumeProject: (projectId: string) => void;
}

const STATUS_ARABIC: Record<DevProjectStatus, string> = {
  active: 'نشط الآن',
  in_progress: 'قيد التطوير',
  ready: 'مكتمل',
  closed: 'مغلق',
  archived: 'مؤرشف',
};

export function ProjectsView({
  projects,
  tasks,
  adminToken = null,
  onAddProject,
  onResumeProject,
}: ProjectsViewProps) {
  const [viewMode, setViewMode] = useState<'os_workbench' | 'workspace_bookmarks'>('os_workbench');
  const [osProjects, setOsProjects] = useState<DevProjectRecord[]>([]);
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [selectedOsProjectId, setSelectedOsProjectId] = useState<string | null>(null);
  const [detail, setDetail] = useState<{
    project: DevProjectRecord;
    fileTree: DevFileTreeNode[];
    snapshots: DevFileSnapshotRecord[];
    packageInfo: {
      dependencies: Record<string, string>;
      devDependencies: Record<string, string>;
      scripts: Record<string, string>;
    };
    tasks: DevTaskRecord[];
    knowledge: DevKnowledgeItemRecord[];
  } | null>(null);

  const [workbenchTab, setWorkbenchTab] = useState<'files' | 'diffs' | 'terminal' | 'bugs'>('files');
  const [selectedFilePath, setSelectedFilePath] = useState<string>('');
  const [editorContent, setEditorContent] = useState<string>('');
  const [editSummary, setEditSummary] = useState<string>('تحديث ملف من محرر المشاريع');
  const [termCmd, setTermCmd] = useState('node --test tests/project.test.mjs');
  const [termOutputs, setTermOutputs] = useState<
    Array<{ at: string; cmd: string; exitCode: number | null; stdout: string; stderr: string }>
  >([]);
  const [newBugTitle, setNewBugTitle] = useState('');
  const [newBugSeverity, setNewBugSeverity] = useState('medium');
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ kind: 'success' | 'error' | 'info'; text: string } | null>(null);

  // Factory Modal inside Projects
  const [showFactory, setShowFactory] = useState(false);
  const [fName, setFName] = useState('');
  const [fKind, setFKind] = useState<DevProjectKind>('web_app');
  const [fDesc, setFDesc] = useState('');

  // Legacy Bookmark Form
  const [showCreate, setShowCreate] = useState(false);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [repository, setRepository] = useState('');
  const [branch, setBranch] = useState('main');
  const [stack, setStack] = useState('React · TypeScript');

  const loadOsProjects = useCallback(async () => {
    try {
      const res = await developerOsClient.listProjects(statusFilter);
      setOsProjects(res.projects);
      setSelectedOsProjectId((prev) => {
        if (prev && res.projects.some((p) => p.id === prev)) return prev;
        return res.projects.find((p) => p.isActiveWorkspace)?.id || res.projects[0]?.id || null;
      });
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'تعذر تحميل المشاريع من الخادم.',
      });
    }
  }, [statusFilter]);

  const loadSelectedDetail = useCallback(async (projectId: string) => {
    try {
      const res = await developerOsClient.getProjectDetail(projectId);
      setDetail(res);
      // Auto-select first file if none selected
      const findFirstFile = (nodes: DevFileTreeNode[]): string | null => {
        for (const n of nodes) {
          if (n.kind === 'file') return n.path;
          if (n.children) {
            const inner = findFirstFile(n.children);
            if (inner) return inner;
          }
        }
        return null;
      };
      const firstPath = findFirstFile(res.fileTree);
      if (firstPath) {
        const fileRes = await developerOsClient.readProjectFile(projectId, firstPath);
        setSelectedFilePath(fileRes.path);
        setEditorContent(fileRes.content);
      }
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'تعذر تحميل تفاصيل المشروع.',
      });
    }
  }, []);

  useEffect(() => {
    void loadOsProjects();
  }, [loadOsProjects]);

  useEffect(() => {
    if (selectedOsProjectId) {
      void loadSelectedDetail(selectedOsProjectId);
    } else {
      setDetail(null);
    }
  }, [selectedOsProjectId, loadSelectedDetail]);

  const handleOpenFile = async (relPath: string) => {
    if (!detail) return;
    setBusy(`read_${relPath}`);
    try {
      const res = await developerOsClient.readProjectFile(detail.project.id, relPath);
      setSelectedFilePath(res.path);
      setEditorContent(res.content);
      setWorkbenchTab('files');
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'تعذر قراءة الملف.',
      });
    } finally {
      setBusy(null);
    }
  };

  const handleSaveFile = async () => {
    if (!detail || !selectedFilePath) return;
    setBusy('save_file');
    setNotice(null);
    try {
      const res = await developerOsClient.writeProjectFile(
        detail.project.id,
        selectedFilePath,
        editorContent,
        editSummary.trim() || 'تحديث من المحرر',
        adminToken
      );
      setNotice({
        kind: 'success',
        text: `تم حفظ "${res.path}" وتسجيل نسخة التغيير #${res.snapshot.versionNum} (+${res.snapshot.additions}/-${res.snapshot.deletions}).`,
      });
      await loadSelectedDetail(detail.project.id);
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'تعذر حفظ الملف.',
      });
    } finally {
      setBusy(null);
    }
  };

  const handleRollbackSnapshot = async (snapshotId: string) => {
    if (!detail) return;
    setBusy(`rb_${snapshotId}`);
    try {
      const res = await developerOsClient.rollbackSnapshot(detail.project.id, snapshotId, adminToken);
      setNotice({
        kind: 'success',
        text: `تم استرجاع الملف "${res.restoredPath}" للحالة السابقة بنجاح.`,
      });
      if (selectedFilePath === res.restoredPath) {
        setEditorContent(res.restoredContent);
      }
      await loadSelectedDetail(detail.project.id);
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'تعذر الاسترجاع.',
      });
    } finally {
      setBusy(null);
    }
  };

  const handleRunCommand = async (cmdOverride?: string) => {
    if (!detail) return;
    const cmdToRun = (cmdOverride ?? termCmd).trim();
    if (!cmdToRun) return;
    setBusy('cmd');
    try {
      const res = await developerOsClient.runProjectCommand(detail.project.id, cmdToRun, adminToken);
      setTermOutputs((prev) => [
        {
          at: new Date().toTimeString().slice(0, 8),
          cmd: res.commandLine || cmdToRun,
          exitCode: res.exitCode,
          stdout: res.stdout,
          stderr: res.stderr || res.error || '',
        },
        ...prev.slice(0, 14),
      ]);
      await loadSelectedDetail(detail.project.id);
    } catch (err) {
      setTermOutputs((prev) => [
        {
          at: new Date().toTimeString().slice(0, 8),
          cmd: cmdToRun,
          exitCode: 1,
          stdout: '',
          stderr: err instanceof Error ? err.message : 'خطأ في التنفيذ',
        },
        ...prev.slice(0, 14),
      ]);
    } finally {
      setBusy(null);
    }
  };

  const handleGitAction = async (action: 'status' | 'log' | 'init') => {
    if (!detail) return;
    setBusy(`git_${action}`);
    try {
      const res = await developerOsClient.runProjectGit(detail.project.id, action, adminToken);
      setTermOutputs((prev) => [
        {
          at: new Date().toTimeString().slice(0, 8),
          cmd: `git ${action}`,
          exitCode: res.ok ? 0 : 1,
          stdout: res.stdout || res.message || '',
          stderr: res.stderr || '',
        },
        ...prev.slice(0, 14),
      ]);
      setWorkbenchTab('terminal');
    } finally {
      setBusy(null);
    }
  };

  const handleLifecycle = async (
    projectId: string,
    action: 'open' | 'archive' | 'close' | 'restore' | 'complete'
  ) => {
    setBusy(`lc_${projectId}_${action}`);
    try {
      await developerOsClient.projectLifecycle(projectId, action, adminToken);
      await loadOsProjects();
      if (selectedOsProjectId === projectId) {
        await loadSelectedDetail(projectId);
      }
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'تعذر تحديث حالة المشروع.',
      });
    } finally {
      setBusy(null);
    }
  };

  const handleAddBug = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detail || !newBugTitle.trim()) return;
    const nextBugs = [
      {
        id: `bug_${Date.now()}`,
        title: newBugTitle.trim(),
        severity: newBugSeverity,
        status: 'open' as const,
        createdAtMs: Date.now(),
      },
      ...detail.project.openBugs,
    ];
    await developerOsClient.updateProject(detail.project.id, { openBugs: nextBugs }, adminToken);
    setNewBugTitle('');
    await loadSelectedDetail(detail.project.id);
  };

  const handleToggleBug = async (bugId: string) => {
    if (!detail) return;
    const nextBugs = detail.project.openBugs.map((b) =>
      b.id === bugId ? { ...b, status: (b.status === 'open' ? 'resolved' : 'open') as 'open' | 'resolved' } : b
    );
    await developerOsClient.updateProject(detail.project.id, { openBugs: nextBugs }, adminToken);
    await loadSelectedDetail(detail.project.id);
  };

  const handleCreateFactory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!fName.trim()) return;
    setBusy('factory');
    try {
      const res = await developerOsClient.createFactoryProject(
        {
          name: fName.trim(),
          description: fDesc.trim() || undefined,
          kind: fKind,
          runVerificationTests: true,
        },
        adminToken
      );
      setFName('');
      setFDesc('');
      setShowFactory(false);
      setSelectedOsProjectId(res.project.id);
      setNotice({
        kind: res.testVerification.ok ? 'success' : 'info',
        text: `تم إنشاء "${res.project.name}" في مسار معزول (${res.project.slug}).`,
      });
      await loadOsProjects();
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'تعذر إنشاء المشروع.',
      });
    } finally {
      setBusy(null);
    }
  };

  const handleSubmitBookmark = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    onAddProject({
      name: name.trim(),
      description: description.trim() || 'مشروع جديد محفوظ لاستكمال التنفيذ السحابي.',
      repository: repository.trim() || 'github.com/org/new-project',
      branch: branch.trim() || 'main',
      stack: stack.trim() || 'TypeScript',
      status: 'in_progress',
      progress: 0,
    });
    setName('');
    setDescription('');
    setRepository('');
    setBranch('main');
    setShowCreate(false);
  };

  const renderTreeNodes = (nodes: DevFileTreeNode[], depth = 0) =>
    nodes.map((node) => (
      <div key={node.path}>
        <button
          type="button"
          onClick={() => (node.kind === 'file' ? void handleOpenFile(node.path) : undefined)}
          className={`flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-xs text-left transition-colors ${
            selectedFilePath === node.path
              ? 'bg-blue-50 text-blue-800 font-bold'
              : 'text-slate-700 hover:bg-slate-100'
          }`}
          style={{ paddingLeft: `${depth * 14 + 8}px` }}
          dir="ltr"
        >
          {node.kind === 'folder' ? (
            <FolderOpen className="h-3.5 w-3.5 text-amber-500 shrink-0" />
          ) : (
            <FileCode2 className="h-3.5 w-3.5 text-blue-600 shrink-0" />
          )}
          <span className="font-mono truncate">{node.name}</span>
        </button>
        {node.children && node.children.length > 0 && renderTreeNodes(node.children, depth + 1)}
      </div>
    ));

  return (
    <div className="space-y-5">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h1 className="text-lg sm:text-xl font-bold text-slate-900">
            إدارة المشاريع وبيئة التطوير المتكاملة
          </h1>
          <p className="mt-0.5 text-xs sm:text-sm text-slate-600">
            مشاريع معزولة على القرص، شجرة ملفات حية، محرر مع استرجاع الفروقات، طرفية آمنة، مستودع Git، وتتبع الأخطاء.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <div className="inline-flex rounded-lg border border-slate-200 bg-white p-1">
            <button
              type="button"
              onClick={() => setViewMode('os_workbench')}
              className={`rounded px-3 py-1.5 text-xs font-bold ${
                viewMode === 'os_workbench' ? 'bg-slate-900 text-white' : 'text-slate-600'
              }`}
            >
              مشاريع MADAR OS ({osProjects.length})
            </button>
            <button
              type="button"
              onClick={() => setViewMode('workspace_bookmarks')}
              className={`rounded px-3 py-1.5 text-xs font-bold ${
                viewMode === 'workspace_bookmarks' ? 'bg-slate-900 text-white' : 'text-slate-600'
              }`}
            >
              المستودعات السريعة ({projects.length})
            </button>
          </div>

          <button
            type="button"
            onClick={() => setShowFactory((v) => !v)}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 text-xs font-bold text-white hover:bg-blue-700 whitespace-nowrap"
          >
            <Factory className="h-3.5 w-3.5" />
            <span>مصنع مشروع جديد</span>
          </button>
        </div>
      </div>

      {notice && (
        <div
          className={`flex items-center justify-between gap-3 rounded-xl border px-4 py-2.5 text-xs font-semibold ${
            notice.kind === 'success'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
              : notice.kind === 'error'
                ? 'border-rose-200 bg-rose-50 text-rose-900'
                : 'border-blue-200 bg-blue-50 text-blue-900'
          }`}
        >
          <span>{notice.text}</span>
          <button type="button" onClick={() => setNotice(null)}>
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {showFactory && (
        <form onSubmit={(e) => void handleCreateFactory(e)} className="rounded-xl border border-blue-200 bg-white p-4 space-y-3">
          <div className="flex items-center justify-between border-b border-slate-200 pb-2.5">
            <h2 className="text-sm font-bold text-slate-900">إنشاء مشروع معزول عبر مصنع MADAR</h2>
            <button type="button" onClick={() => setShowFactory(false)}>
              <X className="h-4 w-4 text-slate-500" />
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <input
              type="text"
              required
              value={fName}
              onChange={(e) => setFName(e.target.value)}
              placeholder="اسم المشروع..."
              className="h-10 rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-900"
            />
            <select
              value={fKind}
              onChange={(e) => setFKind(e.target.value as DevProjectKind)}
              className="h-10 rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-900"
            >
              <option value="web_app">تطبيق ويب</option>
              <option value="inventory_system">نظام مخزون</option>
              <option value="accounting_system">نظام محاسبة</option>
              <option value="api_backend">خدمة API</option>
              <option value="admin_dashboard">لوحة تحكم</option>
              <option value="android_app">تطبيق أندرويد</option>
            </select>
          </div>
          <div className="flex items-center gap-2">
            <input
              type="text"
              value={fDesc}
              onChange={(e) => setFDesc(e.target.value)}
              placeholder="وصف مختصر..."
              className="h-10 flex-1 rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-900"
            />
            <button
              type="submit"
              disabled={busy === 'factory'}
              className="h-10 rounded-lg bg-slate-900 px-4 text-xs font-bold text-white hover:bg-slate-800"
            >
              {busy === 'factory' ? 'جارٍ التوليد...' : 'توليد واختبار'}
            </button>
          </div>
        </form>
      )}

      {viewMode === 'os_workbench' ? (
        <div className="space-y-4">
          {/* Status Filter */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white p-3">
            <div className="flex flex-wrap items-center gap-1.5">
              {['all', 'active', 'in_progress', 'ready', 'closed', 'archived'].map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setStatusFilter(st)}
                  className={`rounded-lg border px-2.5 py-1 text-xs font-semibold ${
                    statusFilter === st
                      ? 'border-blue-600 bg-blue-50 text-blue-800'
                      : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  {st === 'all' ? 'الكل' : STATUS_ARABIC[st as DevProjectStatus]}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => void loadOsProjects()}
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              <span>تحديث القائمة</span>
            </button>
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
            {/* Projects List */}
            <div className="xl:col-span-4 space-y-3">
              {osProjects.map((proj) => {
                const isSelected = selectedOsProjectId === proj.id;
                return (
                  <article
                    key={proj.id}
                    className={`rounded-xl border p-4 space-y-3 transition-colors ${
                      isSelected ? 'border-blue-500 bg-white' : 'border-slate-200 bg-white hover:border-slate-300'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => setSelectedOsProjectId(proj.id)}
                        className="text-right min-w-0 flex-1"
                      >
                        <div className="flex items-center gap-2">
                          <FolderGit2 className="h-4 w-4 text-blue-600 shrink-0" />
                          <h2 className="text-sm font-bold text-slate-900 truncate">{proj.name}</h2>
                        </div>
                        <p className="text-[11px] font-mono text-slate-500 mt-0.5 truncate" dir="ltr">
                          {proj.slug} · v{proj.version}
                        </p>
                      </button>
                      <span className="rounded border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-semibold text-slate-700 shrink-0">
                        {STATUS_ARABIC[proj.status]}
                      </span>
                    </div>

                    <p className="text-xs text-slate-600 line-clamp-2">{proj.description}</p>

                    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2 text-[11px] text-slate-500">
                      <span dir="ltr" className="font-mono">{proj.gitBranch}</span>
                      <span className="font-mono tabular-nums">{proj.openBugs.filter((b) => b.status === 'open').length} bugs</span>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedOsProjectId(proj.id);
                          void handleLifecycle(proj.id, 'open');
                        }}
                        className="rounded border border-blue-200 bg-blue-50 px-2.5 py-1 text-[11px] font-bold text-blue-700 hover:bg-blue-100"
                      >
                        فتح
                      </button>
                      {proj.status === 'archived' || proj.status === 'closed' ? (
                        <button
                          type="button"
                          onClick={() => void handleLifecycle(proj.id, 'restore')}
                          className="rounded border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[11px] font-bold text-emerald-700 hover:bg-emerald-100"
                        >
                          استعادة
                        </button>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={() => void handleLifecycle(proj.id, 'archive')}
                            className="rounded border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
                          >
                            أرشفة
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleLifecycle(proj.id, 'close')}
                            className="rounded border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
                          >
                            إغلاق
                          </button>
                        </>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>

            {/* Active Project IDE Workbench */}
            <div className="xl:col-span-8">
              {!detail ? (
                <div className="rounded-xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-500">
                  اختر مشروعاً من القائمة لعرض ملفاته وطرفيته وتغييراته.
                </div>
              ) : (
                <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
                  {/* Project Metadata Bar */}
                  <div className="border-b border-slate-200 bg-slate-50/80 p-4 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h2 className="text-base font-bold text-slate-900">{detail.project.name}</h2>
                        <p dir="ltr" className="font-mono text-[11px] text-slate-500 text-left break-all">
                          {detail.project.rootPath}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => void handleRunCommand(detail.project.testCommand)}
                          disabled={busy === 'cmd'}
                          className="inline-flex h-8 items-center gap-1 rounded-lg bg-emerald-600 px-3 text-xs font-bold text-white hover:bg-emerald-700"
                        >
                          <Play className="h-3 w-3" />
                          <span>تشغيل الاختبارات</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleGitAction('status')}
                          className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                        >
                          <GitBranch className="h-3.5 w-3.5 text-blue-600" />
                          <span>Git Status</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleGitAction('log')}
                          className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                        >
                          <span>Git Log</span>
                        </button>
                      </div>
                    </div>

                    {/* Workbench Tabs */}
                    <div className="flex flex-wrap items-center gap-1 pt-2">
                      {[
                        { id: 'files', label: 'الملفات والمحرر', icon: Code2 },
                        { id: 'diffs', label: `التغييرات والاسترجاع (${detail.snapshots.length})`, icon: History },
                        { id: 'terminal', label: 'الطرفية والاعتماديات', icon: Terminal },
                        { id: 'bugs', label: `الأخطاء والمعرفة (${detail.project.openBugs.length})`, icon: Bug },
                      ].map((t) => {
                        const Icon = t.icon;
                        return (
                          <button
                            key={t.id}
                            type="button"
                            onClick={() => setWorkbenchTab(t.id as any)}
                            className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-bold ${
                              workbenchTab === t.id
                                ? 'border-slate-900 bg-slate-900 text-white'
                                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                            }`}
                          >
                            <Icon className="h-3.5 w-3.5" />
                            <span>{t.label}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {workbenchTab === 'files' && (
                    <div className="grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x lg:divide-x-reverse divide-slate-200">
                      <div className="lg:col-span-4 p-3 bg-slate-50/40 max-h-[440px] overflow-y-auto">
                        <div className="text-[11px] font-bold text-slate-500 mb-2">شجرة الملفات</div>
                        {renderTreeNodes(detail.fileTree)}
                      </div>

                      <div className="lg:col-span-8 p-3 space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span dir="ltr" className="font-mono text-xs font-bold text-slate-800">
                            {selectedFilePath || 'اختر ملفاً'}
                          </span>
                          <div className="flex items-center gap-2">
                            <input
                              type="text"
                              value={editSummary}
                              onChange={(e) => setEditSummary(e.target.value)}
                              placeholder="سبب التعديل..."
                              className="h-8 rounded border border-slate-200 px-2.5 text-xs text-slate-800 w-44"
                            />
                            <button
                              type="button"
                              disabled={!selectedFilePath || busy === 'save_file'}
                              onClick={() => void handleSaveFile()}
                              className="inline-flex h-8 items-center gap-1 rounded bg-blue-600 px-3 text-xs font-bold text-white hover:bg-blue-700 disabled:opacity-50"
                            >
                              <Save className="h-3.5 w-3.5" />
                              <span>حفظ على القرص</span>
                            </button>
                          </div>
                        </div>

                        <textarea
                          dir="ltr"
                          rows={15}
                          value={editorContent}
                          onChange={(e) => setEditorContent(e.target.value)}
                          className="w-full rounded-lg border border-slate-200 bg-slate-50 p-3 font-mono text-xs leading-6 text-slate-900 text-left focus:border-blue-500 focus:bg-white focus:outline-none"
                        />
                      </div>
                    </div>
                  )}

                  {workbenchTab === 'diffs' && (
                    <div className="p-4 space-y-3 max-h-[500px] overflow-y-auto">
                      {detail.snapshots.length === 0 ? (
                        <p className="text-xs text-slate-500 text-center py-6">لا توجد لقطات مسجلة بعد.</p>
                      ) : (
                        detail.snapshots.map((snap) => (
                          <div key={snap.id} className="rounded-lg border border-slate-200 p-3 space-y-2">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex items-center gap-2 text-xs">
                                <span dir="ltr" className="font-mono font-bold text-slate-900">
                                  {snap.filePath} (v{snap.versionNum})
                                </span>
                                <span dir="ltr" className="font-mono text-[11px] tabular-nums">
                                  <span className="text-emerald-700">+{snap.additions}</span> /{' '}
                                  <span className="text-rose-700">-{snap.deletions}</span>
                                </span>
                              </div>
                              <button
                                type="button"
                                onClick={() => void handleRollbackSnapshot(snap.id)}
                                className="inline-flex h-7 items-center gap-1 rounded border border-amber-300 bg-amber-50 px-2.5 text-[11px] font-bold text-amber-900 hover:bg-amber-100"
                              >
                                <RotateCcw className="h-3 w-3" />
                                <span>استرجاع ما قبل التعديل</span>
                              </button>
                            </div>
                            <p className="text-xs text-slate-600">{snap.diffSummary} · {snap.authorAgent}</p>
                            <div dir="ltr" className="max-h-36 overflow-y-auto rounded bg-slate-50 p-2 font-mono text-[11px] text-left">
                              {snap.diffLines.slice(0, 24).map((l, idx) => (
                                <div
                                  key={idx}
                                  className={
                                    l.type === 'add'
                                      ? 'bg-emerald-50 text-emerald-900'
                                      : l.type === 'remove'
                                        ? 'bg-rose-50 text-rose-900'
                                        : 'text-slate-600'
                                  }
                                >
                                  {l.type === 'add' ? '+' : l.type === 'remove' ? '-' : ' '} {l.content}
                                </div>
                              ))}
                            </div>
                          </div>
                        ))
                      )}
                    </div>
                  )}

                  {workbenchTab === 'terminal' && (
                    <div className="p-4 space-y-4">
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          void handleRunCommand();
                        }}
                        className="flex flex-wrap gap-2"
                      >
                        <input
                          type="text"
                          dir="ltr"
                          value={termCmd}
                          onChange={(e) => setTermCmd(e.target.value)}
                          placeholder="node --test tests/project.test.mjs"
                          className="h-9 flex-1 rounded-lg border border-slate-200 bg-slate-50 px-3 font-mono text-xs text-slate-900 text-left"
                        />
                        <button
                          type="submit"
                          disabled={busy === 'cmd'}
                          className="h-9 rounded-lg bg-slate-900 px-4 text-xs font-bold text-white hover:bg-slate-800"
                        >
                          تشغيل
                        </button>
                      </form>

                      <div className="space-y-2 max-h-60 overflow-y-auto">
                        {termOutputs.map((out, i) => (
                          <div key={i} dir="ltr" className="rounded-lg border border-slate-200 bg-slate-50 p-2.5 font-mono text-[11px] text-left">
                            <div className="flex items-center justify-between text-slate-500">
                              <span>$ {out.cmd}</span>
                              <span className={out.exitCode === 0 ? 'text-emerald-700 font-bold' : 'text-rose-700 font-bold'}>
                                exit {out.exitCode ?? '—'} · {out.at}
                              </span>
                            </div>
                            {out.stdout && <pre className="mt-1 whitespace-pre-wrap text-slate-800">{out.stdout}</pre>}
                            {out.stderr && <pre className="mt-1 whitespace-pre-wrap text-rose-700">{out.stderr}</pre>}
                          </div>
                        ))}
                      </div>

                      <div className="rounded-lg border border-slate-200 p-3 space-y-2">
                        <div className="flex items-center gap-1.5 text-xs font-bold text-slate-900">
                          <Package className="h-4 w-4 text-blue-600" />
                          <span>الاعتماديات والسكربتات (package.json)</span>
                        </div>
                        <div dir="ltr" className="font-mono text-[11px] text-slate-700 text-left space-y-1">
                          <div>scripts: {JSON.stringify(detail.packageInfo.scripts)}</div>
                          <div>dependencies: {JSON.stringify(detail.packageInfo.dependencies)}</div>
                        </div>
                      </div>
                    </div>
                  )}

                  {workbenchTab === 'bugs' && (
                    <div className="p-4 space-y-4">
                      <form onSubmit={(e) => void handleAddBug(e)} className="flex flex-wrap gap-2">
                        <input
                          type="text"
                          value={newBugTitle}
                          onChange={(e) => setNewBugTitle(e.target.value)}
                          placeholder="تسجيل خطأ أو عيب مفتوح..."
                          className="h-9 flex-1 rounded-lg border border-slate-200 px-3 text-xs text-slate-900"
                        />
                        <select
                          value={newBugSeverity}
                          onChange={(e) => setNewBugSeverity(e.target.value)}
                          className="h-9 rounded-lg border border-slate-200 px-2.5 text-xs font-semibold"
                        >
                          <option value="low">منخفض</option>
                          <option value="medium">متوسط</option>
                          <option value="high">عالي</option>
                        </select>
                        <button type="submit" className="h-9 rounded-lg bg-rose-600 px-3 text-xs font-bold text-white">
                          إضافة خطأ
                        </button>
                      </form>

                      <div className="space-y-2">
                        {detail.project.openBugs.map((bug) => (
                          <div key={bug.id} className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 p-2.5 text-xs">
                            <div>
                              <span className="font-bold text-slate-900">{bug.title}</span>
                              <span className="text-slate-500 mr-2">({bug.severity})</span>
                            </div>
                            <button
                              type="button"
                              onClick={() => void handleToggleBug(bug.id)}
                              className={`rounded border px-2.5 py-1 text-[11px] font-bold ${
                                bug.status === 'resolved'
                                  ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                                  : 'border-amber-200 bg-amber-50 text-amber-800'
                              }`}
                            >
                              {bug.status === 'resolved' ? 'محلول (أعد الفتح)' : 'تحديد كمحلول'}
                            </button>
                          </div>
                        ))}
                      </div>

                      <div className="border-t border-slate-200 pt-3 space-y-2">
                        <div className="flex items-center gap-1.5 text-xs font-bold text-slate-900">
                          <Database className="h-4 w-4 text-emerald-600" />
                          <span>المعرفة المعزولة الخاصة بهذا المشروع فقط ({detail.knowledge.length})</span>
                        </div>
                        {detail.knowledge.map((k) => (
                          <div key={k.id} className="rounded-lg border border-slate-200 bg-slate-50 p-2.5 text-xs">
                            <div className="font-bold text-slate-900">{k.title}</div>
                            <p className="text-slate-600 mt-0.5">{k.content}</p>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => setShowCreate((v) => !v)}
              className="inline-flex min-h-[38px] items-center gap-2 rounded-lg bg-slate-900 px-4 py-1.5 text-xs font-semibold text-white"
            >
              <Plus className="h-4 w-4" />
              <span>حفظ مرجع مستودع</span>
            </button>
          </div>

          {showCreate && (
            <form onSubmit={handleSubmitBookmark} className="glass-panel rounded-xl p-4 space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="اسم المشروع"
                  className="h-10 rounded-lg border border-slate-200 bg-white px-3 text-sm"
                />
                <input
                  type="text"
                  dir="ltr"
                  value={repository}
                  onChange={(e) => setRepository(e.target.value)}
                  placeholder="github.com/username/repo"
                  className="h-10 rounded-lg border border-slate-200 bg-white px-3 font-mono text-xs text-left"
                />
                <input
                  type="text"
                  dir="ltr"
                  value={branch}
                  onChange={(e) => setBranch(e.target.value)}
                  className="h-10 rounded-lg border border-slate-200 bg-white px-3 font-mono text-xs text-left"
                />
                <input
                  type="text"
                  value={stack}
                  onChange={(e) => setStack(e.target.value)}
                  className="h-10 rounded-lg border border-slate-200 bg-white px-3 text-sm"
                />
              </div>
              <textarea
                rows={2}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="وصف المشروع"
                className="w-full rounded-lg border border-slate-200 bg-white p-2.5 text-sm"
              />
              <div className="flex justify-end gap-2">
                <button type="submit" className="rounded-lg bg-blue-600 px-4 py-1.5 text-xs font-bold text-white">
                  حفظ
                </button>
              </div>
            </form>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            {projects.map((project) => {
              const projectTasksCount = tasks.filter((t) => t.projectId === project.id).length;
              return (
                <article key={project.id} className="rounded-xl border border-slate-200 bg-white p-4 flex flex-col justify-between gap-3">
                  <div className="space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <h2 className="text-sm font-bold text-slate-900">{project.name}</h2>
                      <span className="text-xs font-semibold text-blue-700">
                        {project.status === 'ready' ? 'مكتمل' : 'قيد العمل'}
                      </span>
                    </div>
                    <p className="text-xs text-slate-600">{project.description}</p>
                    <div className="text-xs text-slate-500 font-mono" dir="ltr">
                      {project.repository} · {project.branch}
                    </div>
                  </div>
                  <div className="flex items-center justify-between border-t border-slate-100 pt-2.5">
                    <span className="text-xs text-slate-600 tabular-nums">{projectTasksCount} مهام · {project.progress}%</span>
                    <button
                      type="button"
                      onClick={() => onResumeProject(project.id)}
                      className="inline-flex items-center gap-1 rounded-lg border border-blue-200 bg-blue-50 px-3 py-1 text-xs font-bold text-blue-700"
                    >
                      <span>استكمال</span>
                      <ArrowUpLeft className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
