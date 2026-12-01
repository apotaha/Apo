import { useMemo, useState } from 'react';
import {
  Download,
  FileArchive,
  Film,
  PackageCheck,
  Search,
  Smartphone,
} from 'lucide-react';
import type { ArtifactType, DeliverableArtifact } from '../../types/workspace';
import { workspaceService } from '../../services/workspaceService';

interface ArtifactsViewProps {
  artifacts: DeliverableArtifact[];
  onOpenTaskWindow: (taskId: string) => void;
}

type TypeFilter = 'all' | ArtifactType;

export function ArtifactsView({ artifacts, onOpenTaskWindow }: ArtifactsViewProps) {
  const [typeFilter, setTypeFilter] = useState<TypeFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [downloadedId, setDownloadedId] = useState<string | null>(null);

  const filtered = useMemo(() => {
    return artifacts.filter((item) => {
      const matchesType = typeFilter === 'all' || item.type === typeFilter;
      const q = searchQuery.trim().toLowerCase();
      const matchesSearch =
        q.length === 0 ||
        item.name.toLowerCase().includes(q) ||
        item.projectName.toLowerCase().includes(q) ||
        item.taskTitle.toLowerCase().includes(q);
      return matchesType && matchesSearch;
    });
  }, [artifacts, typeFilter, searchQuery]);

  const handleDownload = (artifact: DeliverableArtifact) => {
    workspaceService.createDemoDownloadFile(artifact);
    setDownloadedId(artifact.id);
    setTimeout(() => setDownloadedId(null), 2200);
  };

  const getIcon = (type: ArtifactType) => {
    switch (type) {
      case 'zip':
        return FileArchive;
      case 'apk':
        return Smartphone;
      case 'video':
        return Film;
    }
  };

  const getTypeLabel = (type: ArtifactType) => {
    switch (type) {
      case 'zip':
        return 'أرشيف ZIP';
      case 'apk':
        return 'حزمة Android APK';
      case 'video':
        return 'تسجيل فيديو MP4';
    }
  };

  const tabs: Array<{ id: TypeFilter; label: string }> = [
    { id: 'all', label: 'جميع الملفات' },
    { id: 'zip', label: 'حزم ZIP' },
    { id: 'apk', label: 'تطبيقات APK' },
    { id: 'video', label: 'فيديوهات الاختبار' },
  ];

  const getIconColor = (type: ArtifactType) => {
    switch (type) {
      case 'zip':
        return 'bg-amber-50 text-amber-600 border-amber-200';
      case 'apk':
        return 'bg-emerald-50 text-emerald-600 border-emerald-200';
      case 'video':
        return 'bg-rose-50 text-rose-600 border-rose-200';
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-lg font-bold text-slate-900">الملفات والنتائج والمخرجات</h1>
        <p className="mt-0.5 text-sm text-slate-600">
          استعرض ونزّل مخرجات التنفيذ من أرشيفات ZIP وحزم APK وتسجيلات الفيديو السحابية.
        </p>
      </div>

      <div className="glass-panel rounded-2xl p-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex items-center gap-1 rounded-xl border border-slate-200 bg-slate-100/80 p-1 overflow-x-auto no-scrollbar">
          {tabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setTypeFilter(tab.id)}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                typeFilter === tab.id
                  ? 'bg-blue-600 text-white shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="relative">
          <Search
            className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
            aria-hidden="true"
          />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="ابحث باسم الملف أو المشروع..."
            className="h-10 w-full md:w-64 rounded-xl border border-slate-200 bg-white pr-9 pl-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none"
          />
        </div>
      </div>

      <div className="glass-panel rounded-2xl divide-y divide-slate-200/80 overflow-hidden">
        {filtered.length === 0 ? (
          <div className="p-10 text-center">
            <PackageCheck className="mx-auto h-8 w-8 text-blue-500" aria-hidden="true" />
            <p className="mt-3 text-sm font-bold text-slate-900">لا توجد ملفات مطابقة</p>
          </div>
        ) : (
          filtered.map((artifact) => {
            const Icon = getIcon(artifact.type);
            const wasDownloaded = downloadedId === artifact.id;
            return (
              <div
                key={artifact.id}
                className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-4 sm:p-5 hover:bg-blue-50/30 transition-colors"
              >
                <div className="flex items-start gap-3 min-w-0">
                  <div
                    className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border ${getIconColor(
                      artifact.type
                    )}`}
                  >
                    <Icon className="h-5 w-5" aria-hidden="true" />
                  </div>
                  <div className="min-w-0 space-y-1 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 dir="ltr" className="text-sm font-mono font-bold text-slate-900 break-all">
                        {artifact.name}
                      </h2>
                      <span className="text-xs text-blue-700 font-semibold whitespace-nowrap">
                        {getTypeLabel(artifact.type)}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500">
                      <span>{artifact.projectName}</span>
                      <span aria-hidden="true">·</span>
                      <button
                        type="button"
                        onClick={() => onOpenTaskWindow(artifact.taskId)}
                        className="text-slate-700 font-medium hover:text-blue-600 hover:underline text-right break-words"
                      >
                        {artifact.taskTitle}
                      </button>
                      <span aria-hidden="true">·</span>
                      <span dir="ltr" className="font-mono tabular-nums">
                        {artifact.sizeLabel}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span dir="ltr" className="font-mono text-[11px] text-slate-400 break-all">
                        {artifact.checksum}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="flex items-center justify-between sm:justify-end gap-3 shrink-0">
                  <span className="text-xs font-mono tabular-nums text-slate-500" dir="ltr">
                    {artifact.createdAt}
                  </span>

                  <button
                    type="button"
                    onClick={() => handleDownload(artifact)}
                    className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-1.5 text-xs font-semibold text-emerald-700 hover:bg-emerald-100 whitespace-nowrap"
                  >
                    <Download className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
                    <span>{wasDownloaded ? 'تم تنزيل البيان التجريبي' : 'تنزيل'}</span>
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
