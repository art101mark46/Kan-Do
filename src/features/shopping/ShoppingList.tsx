import { useState, type FormEvent } from 'react';
import { Check, ChevronDown, Plus } from 'lucide-react';
import { apiCall, useKanbanStore } from '../../store/useKanbanStore';
import type { Task } from '../../types';

const inputStyle = 'min-w-0 rounded-lg border border-slate-300 bg-white px-3 py-2 text-base text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white';

export function ShoppingList({ boardId, canEdit, canConvert }: {
  boardId: string;
  canEdit: boolean;
  canConvert: boolean;
}) {
  const columns = useKanbanStore((state) => state.columns);
  const tasks = useKanbanStore((state) => state.tasks);
  const boardColumns = columns.filter((column) => column.projectId === boardId);
  const defaultColumn = boardColumns.find((column) => column.id === boardId) ?? boardColumns[0];
  const items = tasks.filter((task) => boardColumns.some((column) => column.id === task.columnId));
  const remaining = items.filter((item) => !item.checked);
  const completed = items.filter((item) => item.checked);
  const [title, setTitle] = useState('');
  const [quantity, setQuantity] = useState('1');
  const [showChecked, setShowChecked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function save(action: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await action();
    } catch {
      setError('Could not save. Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  }

  function addItem(event: FormEvent) {
    event.preventDefault();
    const count = Number(quantity);
    if (!title.trim() || !defaultColumn || !Number.isSafeInteger(count) || count < 1) return;
    void save(async () => {
      const response = await apiCall('/api/tasks', {
        method: 'POST',
        body: JSON.stringify({
          columnId: defaultColumn.id,
          title: title.trim(), quantity: count,
        }),
      });
      const item: Task = await response.json();
      useKanbanStore.setState((state) => ({ tasks: [...state.tasks, item] }));
      setTitle('');
      setQuantity('1');
    });
  }

  function toggle(item: Task) {
    void save(async () => {
      const response = await apiCall(`/api/tasks/${encodeURIComponent(item.id)}`, {
        method: 'PUT', body: JSON.stringify({ checked: !item.checked }),
      });
      const updated: Task = await response.json();
      useKanbanStore.setState((state) => ({
        tasks: state.tasks.map((task) => task.id === updated.id ? updated : task),
      }));
    });
  }

  function convert() {
    if (!window.confirm('Convert this shopping list to Kanban? Its items will become cards in the Items column.')) return;
    void save(async () => {
      const response = await apiCall(`/api/projects/${encodeURIComponent(boardId)}`, {
        method: 'PUT', body: JSON.stringify({ boardType: 'kanban' }),
      });
      const board = await response.json();
      useKanbanStore.setState((state) => ({
        projects: state.projects.map((project) => project.id === boardId ? board : project),
      }));
    });
  }

  function renderItems(list: Task[]) {
    return (
      <ul className="divide-y divide-slate-200 dark:divide-slate-800">
        {list.map((item) => (
          <li key={item.id}>
            <label className="flex min-h-12 items-center gap-3 py-2">
              <input className="h-5 w-5 shrink-0 accent-blue-600" type="checkbox"
                checked={Boolean(item.checked)} disabled={!canEdit || busy}
                onChange={() => toggle(item)} />
              <span className={`min-w-0 flex-1 break-words ${item.checked ? 'text-slate-500 line-through dark:text-slate-400' : ''}`}>
                {item.title}
              </span>
              {item.quantity && <span className="max-w-[40%] break-words text-right text-sm text-slate-600 dark:text-slate-400">{item.quantity}</span>}
            </label>
          </li>
        ))}
      </ul>
    );
  }

  return (
    <section aria-label="Shopping list" className="min-h-0 flex-1 overflow-auto px-4 py-5 text-slate-900 dark:text-slate-100 sm:px-8">
      <div className="mx-auto max-w-2xl rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900 sm:p-6">
        {canEdit && (
          <form onSubmit={addItem} className="mb-4 flex flex-wrap items-end gap-2">
            <label className="flex min-w-36 flex-1 flex-col gap-1 text-sm">Item
              <input className={inputStyle} value={title} onChange={(event) => setTitle(event.target.value)} disabled={busy} maxLength={255} required />
            </label>
            <label className="flex w-24 flex-col gap-1 text-sm sm:w-32">Quantity
              <input className={inputStyle} type="number" inputMode="numeric" min={1} step={1}
                max={Number.MAX_SAFE_INTEGER} required value={quantity}
                onChange={(event) => setQuantity(event.target.value)} disabled={busy} />
            </label>
            <button type="submit" disabled={busy || !title.trim() || !defaultColumn}
              className="inline-flex h-11 items-center gap-1 rounded-lg bg-blue-600 px-3 font-semibold text-white disabled:opacity-50">
              <Plus aria-hidden="true" size={18} /> Add
            </button>
          </form>
        )}
        {error && <p role="alert" className="mb-3 text-sm text-red-600 dark:text-red-400">{error}</p>}
        {remaining.length ? renderItems(remaining) : <p className="py-3 text-sm text-slate-500 dark:text-slate-400">{completed.length ? 'Everything is checked off.' : 'Your shopping list is empty.'}</p>}
        {completed.length > 0 && (
          <div className="mt-3 border-t border-slate-200 dark:border-slate-800">
            <button type="button" aria-expanded={showChecked} onClick={() => setShowChecked(!showChecked)}
              className="flex min-h-12 w-full items-center gap-2 text-left text-sm font-semibold">
              <Check aria-hidden="true" size={16} /> Checked off ({completed.length})
              <ChevronDown aria-hidden="true" size={16} className={`ml-auto ${showChecked ? 'rotate-180' : ''}`} />
            </button>
            {showChecked && renderItems(completed)}
          </div>
        )}
        {canConvert && (
          <button type="button" disabled={busy} onClick={convert}
            className="mt-4 rounded-md py-2 text-sm font-semibold text-blue-700 dark:text-blue-300">
            Convert to Kanban
          </button>
        )}
      </div>
    </section>
  );
}
