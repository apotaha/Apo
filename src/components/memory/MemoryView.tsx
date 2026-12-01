import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Database,
  Lock,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import {
  developerOsClient,
  type DevKnowledgeItemRecord,
  type DevProjectRecord,
  type KnowledgeCategory,
} from '../../services/developerOsClient';
import type { MemoryCategory, MemoryEntry, ProjectItem } from '../../types/workspace';

interface MemoryViewProps {
  entries: MemoryEntry[];
  projects: ProjectItem[];
  adminToken?: string | null;
  onAddEntry: (entry: Omit<MemoryEntry, 'id' | 'createdAt' | 'isDemo'>) => void;
  onDeleteEntry: (entryId: string) => void;
}

const LEGACY_CATEGORY_LABELS: Record<MemoryCategory, string> = {
  decision: 'قرار هندسي',
  architecture: 'بنية ومعمارية',
  constraint: 'قيد أمني / تنظيمي',
  info: 'معلومة مرجعية',
};

const KNOWLEDGE_CATEGORY_LABELS: Record<KnowledgeCategory, string> = {
  tech_preference: 'تفضيلات تقنية',
  coding_standard: 'معايير كتابة الكود',
  approved_stack: 'المكتبات والتقنيات المعتمدة',
  architecture_decision: 'قرارات معمارية',
  project_overview: 'ملخصات المشاريع',
  resolved_bug: 'أخطاء وحلولها',
  conversation_summary: 'نتائج المحادثات السابقة',
  test_result: 'نتائج الاختبارات',
  system_doc: 'وثائق النظام',
  saved_command: 'أوامر وروابط محفوظة',
  automation_procedure: 'إجراءات الأتمتة',
  lesson_learned: 'الدروس المستفادة',
  security_note: 'ملاحظات أمنية',
  reference: 'مرجع عام',
};

export function MemoryView({
  entries,
  projects,
  adminToken,
  onAddEntry,
  onDeleteEntry,
}: MemoryViewProps) {
  const [activeTab, setActiveTab] = useState<'knowledge_os' | 'quick_memory'>('knowledge_os');

  // --- MADAR Knowledge & Context Engine State ---
  const [knowledgeItems, setKnowledgeItems] = useState<DevKnowledgeItemRecord[]>([]);
  const [devProjects, setDevProjects] = useState<DevProjectRecord[]>([]);
  const [trustPolicy, setTrustPolicy] = useState('REFERENCE_DATA_ONLY');
  const [kbQuery, setKbQuery] = useState('');
  const [kbProjectId, setKbProjectId] = useState('');
  const [includeShared, setIncludeShared] = useState(true);
  const [kbCategory, setKbCategory] = useState<string>('all');
  const [loadingKb, setLoadingKb] = useState(false);
  const [kbError, setKbError] = useState<string | null>(null);
  const [showAddKb, setShowAddKb] = useState(false);

  const [kbTitle, setKbTitle] = useState('');
  const [kbContent, setKbContent] = useState('');
  const [kbFormCategory, setKbFormCategory] = useState<KnowledgeCategory>('architecture_decision');
  const [kbFormProjectId, setKbFormProjectId] = useState('');
  const [kbScope, setKbScope] = useState<'project_only' | 'shared_opted_in'>('project_only');
  const [kbTags, setKbTags] = useState('');

  // --- Legacy Quick Memory State (100% Preserved) ---
  const [selectedProject, setSelectedProject] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [showAdd, setShowAdd] = useState(false);
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [category, setCategory] = useState<MemoryCategory>('decision');
  const [projectId, setProjectId] = useState(projects[0]?.id ?? '');

  const loadKnowledge = useCallback(async () => {
    setLoadingKb(true);
    setKbError(null);
    try {
      const [kbRes, projRes] = await Promise.all([
        developerOsClient.listKnowledge({
          q: kbQuery,
          projectId: kbProjectId || null,
          includeShared,
          category: kbCategory,
        }),
        developerOsClient.listProjects('all'),
      ]);
      setKnowledgeItems(kbRes.items);
      setTrustPolicy(kbRes.trustPolicy);
      setDevProjects(projRes.projects);
    } catch (err) {
      setKbError(err instanceof Error ? err.message : 'تعذر تحميل قاعدة المعرفة.');
    } finally {
      setLoadingKb(false);
    }
  }, [kbQuery, kbProjectId, includeShared, kbCategory]);

  useEffect(() => {
    void loadKnowledge();
  }, [loadKnowledge]);

  const filteredEntries = useMemo(() => {
    return entries.filter((item) => {
      const matchesProj = selectedProject === 'all' || item.projectId === selectedProject;
      const q = searchQuery.trim().toLowerCase();
      const matchesSearch =
        q.length === 0 ||
        item.title.toLowerCase().includes(q) ||
        item.content.toLowerCase().includes(q) ||
        item.projectName.toLowerCase().includes(q);
      return matchesProj && matchesSearch;
    });
  }, [entries, selectedProject, searchQuery]);

  const handleCreateKb = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!kbTitle.trim() || !kbContent.trim()) return;
    setKbError(null);
    try {
      await developerOsClient.addKnowledge(
        {
          projectId: kbFormProjectId || null,
          sharedScope: kbFormProjectId ? kbScope : 'shared_opted_in',
          category: kbFormCategory,
          title: kbTitle.trim(),
          content: kbContent.trim(),
          source: 'developer_manual_entry',
          tags: kbTags
            .split(',')
            .map((t) => t.trim())
            .filter(Boolean),
        },
        adminToken
      );
      setKbTitle('');
      setKbContent('');
      setKbTags('');
      setShowAddKb(false);
      await loadKnowledge();
    } catch (err) {
      setKbError(
        err instanceof Error ? err.message : 'يتطلب الحفظ فتح خزنة المطور (Admin Vault) أولاً.'
      );
    }
  };

  const handleDeleteKb = async (itemId: string) => {
    setKbError(null);
    try {
      await developerOsClient.deleteKnowledge(itemId, adminToken);
      await loadKnowledge();
    } catch (err) {
      setKbError(err instanceof Error ? err.message : 'تعذر حذف العنصر.');
    }
  };

  const handleCreateQuick = (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !content.trim()) return;
    const targetProject = projects.find((p) => p.id === projectId);
    onAddEntry({
      projectId: targetProject?.id ?? 'global',
      projectName: targetProject?.name ?? 'ذاكرة عامة',
      title: title.trim(),
      content: content.trim(),
      category,
      author: 'Main Agent',
    });
    setTitle('');
    setContent('');
    setShowAdd(false);
  };

  const projectNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const p of devProjects) map.set(p.id, `${p.name} (${p.slug})`);
    return map;
  }, [devProjects]);

  return (
    <div className="space-y-5">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <h1 className="text-lg font-bold text-slate-900">قاعدة المعرفة والذاكرة المعزولة (MADAR Knowledge OS)</h1>
          <p className="mt-0.5 text-sm text-slate-600">
            14 تصنيفاً للمعرفة الهندسية مع عزل كل مشروع ومنع تسرب السياق وحماية البيانات ضد حقن الأوامر (Prompt Injection).
          </p>
        </div>

        <div className="inline-flex rounded-xl border border-slate-200 bg-slate-100/80 p-1 self-start lg:self-auto">
          <button
            type="button"
            onClick={() => setActiveTab('knowledge_os')}
            className={`rounded-lg px-3 py-1.5 text-xs font-bold transition-colors ${
              activeTab === 'knowledge_os'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            محرك المعرفة ({knowledgeItems.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('quick_memory')}
            className={`rounded-lg px-3 py-1.5 text-xs font-bold transition-colors ${
              activeTab === 'quick_memory'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            الذاكرة المحلية ({entries.length})
          </button>
        </div>
      </div>

      {activeTab === 'knowledge_os' ? (
        <div className="space-y-4">
          {/* Prompt-Injection Trust Boundary Banner */}
          <div className="rounded-xl border border-emerald-200 bg-emerald-50/80 px-4 py-2.5 text-xs text-emerald-950 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-emerald-700 shrink-0" />
              <span>
                <strong>حد الثقة الأمني:</strong> {trustPolicy} — يتم تمرير نصوص المعرفة كمرجع سياقي معزول ولا تُنفذ كأوامر مطلقاً.
              </span>
            </div>
            <div className="flex items-center gap-2">
              {!adminToken && (
                <span className="inline-flex items-center gap-1 text-[11px] font-bold text-amber-800">
                  <Lock className="h-3.5 w-3.5" /> افتح الخزنة للإضافة/الحذف
                </span>
              )}
              <button
                type="button"
                onClick={() => setShowAddKb((v) => !v)}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-slate-900 px-3 text-xs font-bold text-white hover:bg-slate-800"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>توثيق معرفة جديدة</span>
              </button>
            </div>
          </div>

          {kbError && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs text-rose-900">
              {kbError}
            </div>
          )}

          {showAddKb && (
            <form onSubmit={handleCreateKb} className="rounded-2xl border border-slate-200 bg-white p-5 space-y-4">
              <div className="flex items-center justify-between border-b border-slate-200 pb-3">
                <h2 className="text-sm font-bold text-slate-900">إضافة سجل معرفة جديد إلى المستودع الدائم</h2>
                <button type="button" onClick={() => setShowAddKb(false)} className="text-slate-400 hover:text-slate-700">
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">المشروع</label>
                  <select
                    value={kbFormProjectId}
                    onChange={(e) => setKbFormProjectId(e.target.value)}
                    className="h-9 w-full rounded-xl border border-slate-200 bg-white px-2.5 text-xs"
                  >
                    <option value="">معرفة عامة (مشتركة)</option>
                    {devProjects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">نطاق العزل</label>
                  <select
                    value={kbFormProjectId ? kbScope : 'shared_opted_in'}
                    disabled={!kbFormProjectId}
                    onChange={(e) => setKbScope(e.target.value as 'project_only' | 'shared_opted_in')}
                    className="h-9 w-full rounded-xl border border-slate-200 bg-white px-2.5 text-xs disabled:opacity-60"
                  >
                    <option value="project_only">معزول للمشروع فقط (Project Only)</option>
                    <option value="shared_opted_in">مشترك باختيار صريح (Shared Opted-In)</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">التصنيف (من 14 فئة)</label>
                  <select
                    value={kbFormCategory}
                    onChange={(e) => setKbFormCategory(e.target.value as KnowledgeCategory)}
                    className="h-9 w-full rounded-xl border border-slate-200 bg-white px-2.5 text-xs"
                  >
                    {(Object.keys(KNOWLEDGE_CATEGORY_LABELS) as KnowledgeCategory[]).map((cat) => (
                      <option key={cat} value={cat}>
                        {KNOWLEDGE_CATEGORY_LABELS[cat]}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">الوسوم (Tags)</label>
                  <input
                    type="text"
                    value={kbTags}
                    onChange={(e) => setKbTags(e.target.value)}
                    placeholder="sqlite, security, auth"
                    dir="ltr"
                    className="h-9 w-full rounded-xl border border-slate-200 bg-white px-3 font-mono text-xs"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">العنوان</label>
                <input
                  type="text"
                  required
                  value={kbTitle}
                  onChange={(e) => setKbTitle(e.target.value)}
                  placeholder="مثال: قرار اعتماد التحقق الصارم من المسارات داخل كل مشروع"
                  className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">المحتوى التفصيلي</label>
                <textarea
                  rows={3}
                  required
                  value={kbContent}
                  onChange={(e) => setKbContent(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 bg-white p-3 text-sm"
                />
              </div>

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowAddKb(false)}
                  className="h-9 rounded-xl border border-slate-200 bg-white px-4 text-xs font-semibold text-slate-700"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  className="h-9 rounded-xl bg-blue-600 px-5 text-xs font-bold text-white hover:bg-blue-700"
                >
                  حفظ في قاعدة المعرفة
                </button>
              </div>
            </form>
          )}

          {/* Filter & Relevance Search Bar */}
          <div className="rounded-2xl border border-slate-200 bg-white p-4 grid grid-cols-1 md:grid-cols-12 gap-3 items-center">
            <div className="md:col-span-4 relative">
              <Search className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="search"
                value={kbQuery}
                onChange={(e) => setKbQuery(e.target.value)}
                placeholder="بحث ذكي مرتبط بالسياق (ترتيب بالصلة)..."
                className="h-9 w-full rounded-xl border border-slate-200 bg-slate-50 pr-9 pl-3 text-xs focus:border-blue-500 focus:bg-white focus:outline-none"
              />
            </div>

            <select
              value={kbProjectId}
              onChange={(e) => setKbProjectId(e.target.value)}
              aria-label="تصفية حسب المشروع المعزول"
              className="md:col-span-3 h-9 rounded-xl border border-slate-200 bg-white px-2.5 text-xs"
            >
              <option value="">كل المشاريع والمعرفة العامة</option>
              {devProjects.map((p) => (
                <option key={p.id} value={p.id}>
                  مشروع: {p.name}
                </option>
              ))}
            </select>

            <select
              value={kbCategory}
              onChange={(e) => setKbCategory(e.target.value)}
              aria-label="تصفية حسب التصنيف"
              className="md:col-span-2 h-9 rounded-xl border border-slate-200 bg-white px-2.5 text-xs"
            >
              <option value="all">كل التصنيفات (14)</option>
              {(Object.keys(KNOWLEDGE_CATEGORY_LABELS) as KnowledgeCategory[]).map((cat) => (
                <option key={cat} value={cat}>
                  {KNOWLEDGE_CATEGORY_LABELS[cat]}
                </option>
              ))}
            </select>

            <label className="md:col-span-2 flex items-center gap-1.5 text-[11px] font-semibold text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={includeShared}
                onChange={(e) => setIncludeShared(e.target.checked)}
              />
              <span>إدراج المعرفة المشتركة</span>
            </label>

            <button
              type="button"
              onClick={() => void loadKnowledge()}
              className="md:col-span-1 inline-flex h-9 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
              title="تحديث النتائج"
            >
              <RefreshCw className={`h-4 w-4 ${loadingKb ? 'animate-spin' : ''}`} />
            </button>
          </div>

          {/* Results Grid */}
          {knowledgeItems.length === 0 ? (
            <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center">
              <Database className="mx-auto h-8 w-8 text-blue-500" />
              <p className="mt-3 text-sm font-bold text-slate-900">لا توجد عناصر معرفة مطابقة للتصفية الحالية</p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {knowledgeItems.map((item) => (
                <article key={item.id} className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3 flex flex-col justify-between">
                  <div className="space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="space-y-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
                          <span className="font-bold text-blue-700">
                            {KNOWLEDGE_CATEGORY_LABELS[item.category] || item.category}
                          </span>
                          <span>·</span>
                          <span className="font-medium text-slate-700">
                            {item.projectId ? projectNameById.get(item.projectId) || item.projectId : 'عام للمطور'}
                          </span>
                          <span>·</span>
                          <span className={item.sharedScope === 'project_only' ? 'text-amber-700 font-semibold' : 'text-emerald-700 font-semibold'}>
                            {item.sharedScope === 'project_only' ? 'معزول للمشروع' : 'مشترك'}
                          </span>
                        </div>
                        <h2 className="text-sm font-bold text-slate-900">{item.title}</h2>
                      </div>

                      <button
                        type="button"
                        onClick={() => void handleDeleteKb(item.id)}
                        aria-label={`حذف ${item.title}`}
                        className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600 shrink-0"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>

                    {item.injectionWarnings.length > 0 && (
                      <div className="rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-[11px] text-amber-900 flex items-center gap-1.5">
                        <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-700" />
                        <span>تحذير عزل محتوى مشبوه ({item.injectionWarnings.join(', ')}) — مُعلّم كمرجع فقط.</span>
                      </div>
                    )}

                    <p className="text-xs text-slate-700 leading-relaxed whitespace-pre-wrap">{item.content}</p>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2.5 text-[11px] text-slate-500">
                    <span className="font-mono">
                      المصدر: {item.source} {typeof item.relevanceScore === 'number' && kbQuery.trim() ? `· صلة ${item.relevanceScore}` : ''}
                    </span>
                    <span className="font-mono tabular-nums" dir="ltr">
                      {new Date(item.updatedAtMs).toLocaleDateString('en-CA')}
                    </span>
                  </div>
                </article>
              ))}
            </div>
          )}
        </div>
      ) : (
        /* Quick Local Memory Tab (100% Preserved Original Functionality) */
        <div className="space-y-5">
          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => setShowAdd((v) => !v)}
              className="inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-gradient-to-l from-blue-600 to-emerald-500 px-4 py-2 text-sm font-semibold text-white hover:opacity-95 whitespace-nowrap shadow-sm"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span>إضافة قيد للذاكرة</span>
            </button>
          </div>

          {showAdd && (
            <form onSubmit={handleCreateQuick} className="glass-panel rounded-2xl p-5 space-y-4">
              <div className="flex items-center justify-between border-b border-slate-200/80 pb-3">
                <h2 className="text-sm font-bold text-slate-900">توثيق قرار أو معلومة دائمة</h2>
                <button
                  type="button"
                  onClick={() => setShowAdd(false)}
                  aria-label="إغلاق"
                  className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">المشروع</label>
                  <select
                    value={projectId}
                    onChange={(e) => setProjectId(e.target.value)}
                    className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-900 focus:border-blue-500 focus:outline-none"
                  >
                    {projects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                    <option value="global">عام لجميع المشاريع</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">التصنيف</label>
                  <select
                    value={category}
                    onChange={(e) => setCategory(e.target.value as MemoryCategory)}
                    className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-900 focus:border-blue-500 focus:outline-none"
                  >
                    <option value="decision">قرار هندسي</option>
                    <option value="architecture">بنية ومعمارية</option>
                    <option value="constraint">قيد أمني / تنظيمي</option>
                    <option value="info">معلومة مرجعية</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">العنوان</label>
                  <input
                    type="text"
                    required
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="عنوان مختصر للقرار"
                    className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-900 focus:border-blue-500 focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">التفاصيل</label>
                <textarea
                  rows={3}
                  required
                  value={content}
                  onChange={(e) => setContent(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 bg-white p-3 text-sm text-slate-900 focus:border-blue-500 focus:outline-none"
                />
              </div>

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowAdd(false)}
                  className="min-h-[38px] rounded-xl border border-slate-200 bg-white px-4 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  className="min-h-[38px] rounded-xl bg-blue-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-blue-700"
                >
                  حفظ في الذاكرة
                </button>
              </div>
            </form>
          )}

          <div className="glass-panel rounded-2xl p-4 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
            <div className="relative flex-1">
              <Search
                className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
                aria-hidden="true"
              />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="ابحث داخل القرارات والمعلومات المحفوظة..."
                className="h-10 w-full rounded-xl border border-slate-200 bg-white pr-9 pl-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none"
              />
            </div>

            <select
              aria-label="تصفية حسب المشروع"
              value={selectedProject}
              onChange={(e) => setSelectedProject(e.target.value)}
              className="h-10 rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-900 focus:border-blue-500 focus:outline-none"
            >
              <option value="all">جميع المشاريع</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>

          {filteredEntries.length === 0 ? (
            <div className="glass-panel rounded-2xl p-10 text-center">
              <Database className="mx-auto h-8 w-8 text-blue-500" aria-hidden="true" />
              <p className="mt-3 text-sm font-bold text-slate-900">لا توجد سجلات مطابقة في الذاكرة</p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {filteredEntries.map((entry) => {
                const categoryAccent =
                  entry.category === 'constraint'
                    ? 'text-red-600'
                    : entry.category === 'architecture'
                      ? 'text-blue-600'
                      : entry.category === 'info'
                        ? 'text-amber-600'
                        : 'text-emerald-700';

                return (
                  <article
                    key={entry.id}
                    className="glass-panel rounded-2xl p-5 flex flex-col justify-between gap-3"
                  >
                    <div className="space-y-2">
                      <div className="flex items-start justify-between gap-3">
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                            <span className={`font-bold ${categoryAccent}`}>
                              {LEGACY_CATEGORY_LABELS[entry.category]}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span>{entry.projectName}</span>
                          </div>
                          <h2 className="text-base font-bold text-slate-900">{entry.title}</h2>
                        </div>

                        <button
                          type="button"
                          onClick={() => onDeleteEntry(entry.id)}
                          aria-label={`حذف ${entry.title}`}
                          className="rounded-lg p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600"
                        >
                          <Trash2 className="h-4 w-4" aria-hidden="true" />
                        </button>
                      </div>

                      <p className="text-sm text-slate-600 leading-relaxed">{entry.content}</p>
                    </div>

                    <div className="flex items-center justify-between border-t border-slate-200/80 pt-3 text-xs text-slate-500">
                      <span>بواسطة: {entry.author}</span>
                      <span className="font-mono tabular-nums" dir="ltr">
                        {entry.createdAt}
                      </span>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
