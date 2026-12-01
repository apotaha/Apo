import { useState } from 'react';
import { ChevronDown, ChevronLeft, FileCode2, Folder, FolderOpen } from 'lucide-react';
import type { ProjectFileNode } from '../../types/workspace';

interface ProjectFilesWindowProps {
  projectName: string;
  fileTree: ProjectFileNode[];
  onSelectFile?: (path: string) => void;
}

export function ProjectFilesWindow({
  projectName,
  fileTree,
  onSelectFile,
}: ProjectFilesWindowProps) {
  const [expandedPaths, setExpandedPaths] = useState<Record<string, boolean>>({
    src: true,
    'src/components': true,
    'src/styles': true,
    tests: true,
    docs: true,
    android: true,
  });

  const toggleFolder = (path: string) => {
    setExpandedPaths((prev) => ({ ...prev, [path]: !prev[path] }));
  };

  const renderNode = (node: ProjectFileNode, depth = 0) => {
    const isFolder = node.kind === 'folder';
    const isOpen = Boolean(expandedPaths[node.path]);

    return (
      <div key={node.id}>
        <button
          type="button"
          onClick={() => (isFolder ? toggleFolder(node.path) : onSelectFile?.(node.path))}
          className="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-xs hover:bg-blue-50/70 transition-colors"
          style={{ paddingInlineStart: `${depth * 14 + 10}px` }}
        >
          <span className="flex items-center gap-2 min-w-0">
            {isFolder ? (
              <>
                {isOpen ? (
                  <ChevronDown className="h-3.5 w-3.5 shrink-0 text-slate-500" />
                ) : (
                  <ChevronLeft className="h-3.5 w-3.5 shrink-0 text-slate-500" />
                )}
                {isOpen ? (
                  <FolderOpen className="h-4 w-4 shrink-0 text-amber-500" />
                ) : (
                  <Folder className="h-4 w-4 shrink-0 text-amber-500" />
                )}
              </>
            ) : (
              <FileCode2 className="h-4 w-4 shrink-0 text-blue-600 mr-4" />
            )}
            <span dir="ltr" className="truncate font-mono text-slate-800">
              {node.name}
            </span>
          </span>

          {node.status && node.status !== 'unchanged' && (
            <span
              className={`text-[10px] font-semibold shrink-0 ${
                node.status === 'added' ? 'text-emerald-600' : 'text-blue-600'
              }`}
            >
              {node.status === 'added' ? 'مضاف' : 'معدل'}
            </span>
          )}
        </button>

        {isFolder && isOpen && node.children && (
          <div className="space-y-0.5">
            {node.children.map((child) => renderNode(child, depth + 1))}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="glass-panel rounded-2xl overflow-hidden flex flex-col h-full">
      <div className="flex items-center justify-between gap-2 border-b border-slate-200/80 bg-gradient-to-l from-amber-50/60 via-white to-blue-50/60 px-4 py-3">
        <div>
          <h3 className="text-sm font-semibold text-slate-900">ملفات المشروع</h3>
          <p className="text-[11px] text-slate-500">{projectName}</p>
        </div>
        <span className="text-[11px] font-medium text-blue-700">شجرة المجلدات</span>
      </div>

      <div className="p-3 overflow-y-auto flex-1 max-h-[360px]">
        {fileTree.length === 0 ? (
          <p className="py-8 text-center text-xs text-slate-500">
            لا توجد ملفات محمّلة في شجرة هذه المهمة بعد.
          </p>
        ) : (
          <div className="space-y-0.5">{fileTree.map((node) => renderNode(node, 0))}</div>
        )}
      </div>
    </div>
  );
}
