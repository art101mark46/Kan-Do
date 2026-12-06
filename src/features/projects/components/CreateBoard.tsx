import { useEffect, useRef, useState, type FormEvent } from 'react';
import { apiCall, useKanbanStore } from '../../../store/useKanbanStore';
import type { Project } from '../../../types';

export function CreateBoard({ onClose }: { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { dialog.current?.showModal(); }, []);
  const [name, setName] = useState('');
  const [shopping, setShopping] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function create(event: FormEvent) {
    event.preventDefault();
    if (!name.trim() || busy) return;
    const fields = { name: name.trim(), color: '#3b82f6', category: 'general' as const, tags: [] };
    if (!shopping) {
      useKanbanStore.getState().addProject(fields);
      onClose();
      return;
    }
    setBusy(true);
    setError('');
    try {
      const response = await apiCall('/api/projects', {
        method: 'POST',
        body: JSON.stringify({ ...fields, boardType: 'shopping' }),
      });
      const board: Project = await response.json();
      // The database creates the Items column in the same transaction as the board.
      useKanbanStore.setState((state) => ({
        projects: [...state.projects, board],
        columns: [...state.columns, { id: board.id, projectId: board.id, title: 'Items' }],
        activeProjectId: board.id,
      }));
      onClose();
    } catch {
      setError('Could not create the shopping list. Check your connection and try again.');
      setBusy(false);
    }
  }

  return (
    <dialog ref={dialog} onCancel={(event) => { event.preventDefault(); if (!busy) onClose(); }}
      aria-labelledby="create-board-title"
      className="fixed inset-0 m-auto w-[calc(100%-2rem)] max-w-sm rounded-xl border border-slate-200 bg-white p-5 text-slate-900 shadow-xl backdrop:bg-black/60 dark:border-slate-700 dark:bg-slate-900 dark:text-white">
      <form onSubmit={(event) => void create(event)} className="space-y-4">
        <h2 id="create-board-title" className="text-lg font-bold">Create a board</h2>
        <label className="flex flex-col gap-1 text-sm">Board name
          <input autoFocus required maxLength={255} value={name} onChange={(event) => setName(event.target.value)}
            className="rounded-lg border border-slate-300 bg-transparent px-3 py-2 text-base dark:border-slate-700" />
        </label>
        <label className="flex min-h-10 items-center gap-2">
          <input type="checkbox" checked={shopping} onChange={(event) => setShopping(event.target.checked)} className="h-5 w-5 accent-blue-600" />
          Shopping list
        </label>
        {error && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{error}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} disabled={busy} className="rounded-lg px-3 py-2 font-semibold">Cancel</button>
          <button type="submit" disabled={busy || !name.trim()} className="rounded-lg bg-blue-600 px-3 py-2 font-semibold text-white disabled:opacity-50">Create board</button>
        </div>
      </form>
    </dialog>
  );
}
