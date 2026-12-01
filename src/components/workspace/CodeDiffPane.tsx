import { useState } from 'react';
import { FileCode2, GitCommitHorizontal } from 'lucide-react';
import type { CodeFileChange } from '../../types/workspace';

interface CodeDiffPaneProps {
  files: CodeFileChange[];
  initialSelectedPath?: string;
}

export function CodeDiffPane({ files, initialSelectedPath }: CodeDiffPaneProps) {
  const initialIndex = initialSelectedPath
    ? Math.max(
        0,
        files.findIndex((f) => f.path === initialSelectedPath)
      )
    : 0;

  const [selectedIndex, setSelectedIndex] = useState(initialIndex);
  const [viewMode, setViewMode] = useState<'diff' | 'code'>('diff');

  if (files.length === 0) {
    return (
      <div className="glass-panel rounded-2xl p-8 text-center">
        <FileCode2 className="mx-auto h-8 w-8 text-blue-500" aria-hidden="true" />
        <h3 className="mt-3 text-sm font-semibold text-slate-900">
          لا توجد تعديلات برمجية مسجلة لهذه المهمة بعد
        </h3>
        <p className="mt-1 text-xs text-slate-500">
          عند بدء الوكيل بتعديل ملفات المستودع، ستظهر الملفات وسجل الفروقات هنا.
        </p>
      </div>
    );
  }

  const activeFile = files[selectedIndex] ?? files[0];

  const changeTypeLabel = (type: CodeFileChange['changeType']) => {
    switch (type) {
      case 'added':
        return 'ملف مضاف';
      case 'modified':
        return 'تعديل';
      case 'deleted':
        return 'محذوف';
    }
  };

  return (
    <div className="glass-panel rounded-2xl overflow-hidden flex flex-col">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200/80 bg-gradient-to-l from-blue-50/70 via-white to-emerald-50/50 px-4 py-2.5">
        <div className="flex items-center gap-2">
          <GitCommitHorizontal className="h-4 w-4 text-blue-600" aria-hidden="true" />
          <span className="text-xs sm:text-sm font-semibold text-slate-900">
            محرر الأكواد وسجل التغييرات
          </span>
          <span className="text-xs font-mono tabular-nums text-slate-500">
            ({files.length} ملفات)
          </span>
        </div>

        <div className="flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-100/80 p-0.5">
          <button
            type="button"
            onClick={() => setViewMode('diff')}
            className={`rounded-md px-3 py-1 text-xs font-semibold transition-colors whitespace-nowrap ${
              viewMode === 'diff'
                ? 'bg-blue-600 text-white shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            سجل التغييرات
          </button>
          <button
            type="button"
            onClick={() => setViewMode('code')}
            className={`rounded-md px-3 py-1 text-xs font-semibold transition-colors whitespace-nowrap ${
              viewMode === 'code'
                ? 'bg-emerald-600 text-white shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            محتوى الملف
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x lg:divide-x-reverse divide-slate-200/80">
        <div className="lg:col-span-4 p-2 space-y-1 max-h-[340px] overflow-y-auto bg-white/60">
          {files.map((file, index) => {
            const isSelected = index === selectedIndex;
            return (
              <button
                key={file.path}
                type="button"
                onClick={() => setSelectedIndex(index)}
                className={`w-full rounded-xl px-3 py-2.5 text-right transition-colors ${
                  isSelected
                    ? 'bg-blue-50 text-blue-800 border border-blue-200'
                    : 'text-slate-700 hover:bg-slate-100/70 border border-transparent'
                }`}
              >
                <p dir="ltr" className="truncate font-mono text-xs font-semibold text-left">
                  {file.path}
                </p>
                <div className="mt-1 flex items-center justify-between text-[11px] text-slate-500">
                  <span>{changeTypeLabel(file.changeType)}</span>
                  <span className="font-mono tabular-nums" dir="ltr">
                    <span className="text-emerald-600 font-semibold">+{file.additions}</span>
                    {' / '}
                    <span className="text-red-600 font-semibold">-{file.deletions}</span>
                  </span>
                </div>
              </button>
            );
          })}
        </div>

        <div className="lg:col-span-8 bg-slate-50/90 text-slate-800 flex flex-col">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/80 bg-white px-4 py-2.5 text-xs">
            <span dir="ltr" className="font-mono font-semibold text-slate-800 break-all">
              {activeFile.path}
            </span>
            <span className="text-slate-500">{activeFile.diffSummary}</span>
          </div>

          <div
            dir="ltr"
            className="max-h-[340px] overflow-auto p-3 font-mono text-xs leading-6 text-left"
          >
            {viewMode === 'diff'
              ? activeFile.diffLines.map((line, i) => (
                  <div
                    key={i}
                    className={`flex items-start gap-3 px-2 rounded-xs ${
                      line.type === 'add'
                        ? 'bg-emerald-50 text-emerald-900'
                        : line.type === 'remove'
                          ? 'bg-red-50 text-red-900'
                          : 'text-slate-700'
                    }`}
                  >
                    <span className="w-8 shrink-0 select-none text-right tabular-nums text-slate-400">
                      {line.lineNumber}
                    </span>
                    <span
                      className={`w-3 shrink-0 select-none font-bold ${
                        line.type === 'add'
                          ? 'text-emerald-600'
                          : line.type === 'remove'
                            ? 'text-red-600'
                            : 'text-slate-400'
                      }`}
                    >
                      {line.type === 'add' ? '+' : line.type === 'remove' ? '-' : ' '}
                    </span>
                    <pre className="whitespace-pre-wrap break-all">{line.content}</pre>
                  </div>
                ))
              : activeFile.content.split('\n').map((line, idx) => (
                  <div key={idx} className="flex items-start gap-3 px-2 text-slate-800">
                    <span className="w-8 shrink-0 select-none text-right tabular-nums text-slate-400">
                      {idx + 1}
                    </span>
                    <pre className="whitespace-pre-wrap break-all">{line}</pre>
                  </div>
                ))}
          </div>
        </div>
      </div>
    </div>
  );
}
