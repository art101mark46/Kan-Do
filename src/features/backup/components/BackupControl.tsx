import React, { useEffect, useRef, useState } from 'react';
import { useKanbanStore } from '../../../store/useKanbanStore';
import { Archive, ChevronDown, Download, Upload } from 'lucide-react';

export const BackupControl: React.FC = () => {
  const { projects, columns, tasks, importStoreData } = useKanbanStore();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    const dismissOutside = (event: PointerEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', dismissOutside);
    return () => document.removeEventListener('pointerdown', dismissOutside);
  }, [open]);

  function closeMenu() {
    setOpen(false);
    buttonRef.current?.focus();
  }


  const handleExport = () => {
    const dataStr = JSON.stringify({ projects, columns, tasks }, null, 2);
    const blob = new Blob([dataStr], { type: 'application/json' });
    const url = URL.createObjectURL(blob);

    const link = document.createElement('a');
    link.href = url;
    link.download = `kanban-backup-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const handleImport = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (event) => {
      try {
        const parsed = JSON.parse(event.target?.result as string);
        if (parsed.projects && parsed.columns && parsed.tasks) {
          importStoreData(parsed);
          alert('Board imported successfully!');
        } else {
          alert('Invalid backup file structure.');
        }
      } catch (err) {
        alert('Failed to parse JSON file.');
      }
      if (fileInputRef.current) fileInputRef.current.value = '';
    };
    reader.readAsText(file);
  };

  return (
    <div ref={menuRef} className="relative"
      onKeyDown={(event) => {
        if (event.key === 'Escape' && open) {
          event.stopPropagation();
          closeMenu();
        }
      }}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}>
      <button
        ref={buttonRef}
        type="button"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        aria-controls="backup-actions"
        aria-label="Backup"
        title="Import and export JSON"
        className="flex items-center gap-1.5 rounded-md bg-slate-100 p-2 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 sm:px-3 sm:py-1.5"
      >
        <Archive className="h-4 w-4" aria-hidden="true" />
        <span className="hidden sm:inline">Backup</span>
        <ChevronDown className="h-3 w-3" aria-hidden="true" />
      </button>

      <div id="backup-actions" hidden={!open}
        className="absolute right-0 top-full z-20 mt-2 w-40 rounded-lg border border-slate-200 bg-white p-1 text-sm text-slate-700 shadow-lg dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200">
        <button type="button" onClick={() => { handleExport(); closeMenu(); }}
          className="flex min-h-10 w-full items-center gap-2 rounded-md px-2 text-left hover:bg-slate-100 dark:hover:bg-slate-800">
          <Download className="h-4 w-4" aria-hidden="true" /> Export JSON
        </button>
        <button type="button" onClick={() => { closeMenu(); fileInputRef.current?.click(); }}
          className="flex min-h-10 w-full items-center gap-2 rounded-md px-2 text-left hover:bg-slate-100 dark:hover:bg-slate-800">
          <Upload className="h-4 w-4" aria-hidden="true" /> Import JSON
        </button>
      </div>

      <input
        type="file"
        ref={fileInputRef}
        onChange={handleImport}
        accept=".json"
        className="hidden"
      />
    </div>
  );
};