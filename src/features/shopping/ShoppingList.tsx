import { useState, type FormEvent } from 'react';
import { Check, ChevronDown, Pencil, Plus, Trash2 } from 'lucide-react';
import { apiCall, useKanbanStore } from '../../store/useKanbanStore';
import type { Task } from '../../types';

const inputStyle = 'min-w-0 rounded-lg border border-slate-300 bg-white px-3 py-2 text-base text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white';

const actionStyle = 'inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-slate-600 hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-blue-600 disabled:opacity-50 dark:text-slate-300 dark:hover:bg-slate-800';

function parseQuantity(value: string) {
  const count = Number(value);
  return Number.isSafeInteger(count) && count > 0 ? count : null;
}

export function ShoppingList({ boardId, canEdit, canConvert, onTrash }: {
  boardId: string;
  canEdit: boolean;
  canConvert: boolean;
  onTrash: (item: Task) => void;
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
  const [notice, setNotice] = useState('');
  const [editing, setEditing] = useState<{ item: Task; title: string; quantity: string } | null>(null);

  async function save(action: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError('');
    setNotice('');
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
    const count = parseQuantity(quantity);
    if (!title.trim() || !defaultColumn || count === null) return;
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

  async function updateItem(id: string, fields: { title?: string; quantity?: number; checked?: boolean }) {
    const response = await apiCall(`/api/tasks/${encodeURIComponent(id)}`, {
      method: 'PUT', body: JSON.stringify(fields),
    });
    const updated: Task = await response.json();
    useKanbanStore.setState((state) => ({
      tasks: state.tasks.map((task) => task.id === updated.id ? updated : task),
    }));
  }

  function startEdit(item: Task) {
    const current = item.quantity ?? '1';
    setEditing({ item, title: item.title, quantity: parseQuantity(current) === null ? '' : current });
    setError('');
    setNotice('');
  }

  function saveEdit(event: FormEvent) {
    event.preventDefault();
    if (!editing || !editing.title.trim()) return;
    const count = parseQuantity(editing.quantity);
    const keepLegacyQuantity = editing.quantity === '' &&
      Boolean(editing.item.quantity) && parseQuantity(editing.item.quantity ?? '') === null;
    if (count === null && !keepLegacyQuantity) return;
    void save(async () => {
      await updateItem(editing.item.id, {
        title: editing.title.trim(),
        ...(count !== null && { quantity: count }),
      });
      setEditing(null);
      setNotice('Item updated.');
    });
  }

  function removeItem(item: Task) {
    void save(async () => {
      await apiCall(`/api/tasks/${encodeURIComponent(item.id)}`, { method: 'DELETE' });
      useKanbanStore.setState((state) => ({ tasks: state.tasks.filter((task) => task.id !== item.id) }));
      onTrash(item);
      setNotice('Item moved to Trash.');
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
            {canEdit && editing?.item.id === item.id ? (
              <form onSubmit={saveEdit} className="flex flex-wrap items-end gap-2 py-3" aria-label="Edit shopping item">
                <label className="flex min-w-36 flex-1 flex-col gap-1 text-sm">Item name
                  <input autoFocus className={inputStyle} value={editing.title} required maxLength={255} disabled={busy}
                    onChange={(event) => setEditing({ ...editing, title: event.target.value })} />
                </label>
                <label className="flex w-24 flex-col gap-1 text-sm sm:w-32">Quantity
                  <input className={inputStyle} type="number" inputMode="numeric" min={1} step={1} max={Number.MAX_SAFE_INTEGER}
                    placeholder={item.quantity ?? undefined} value={editing.quantity} disabled={busy}
                    onChange={(event) => setEditing({ ...editing, quantity: event.target.value })} />
                </label>
                <div className="flex gap-2">
                  <button type="submit" disabled={busy || !editing.title.trim()}
                    className="min-h-11 rounded-lg bg-blue-600 px-3 text-sm font-semibold text-white disabled:opacity-50">Save</button>
                  <button type="button" disabled={busy} onClick={() => setEditing(null)}
                    className="min-h-11 rounded-lg px-3 text-sm font-semibold hover:bg-slate-100 dark:hover:bg-slate-800">Cancel</button>
                </div>
              </form>
            ) : (
              <div className="flex items-center gap-1">
                <label className="flex min-h-12 min-w-0 flex-1 items-center gap-3 py-2">
                  <input className="h-5 w-5 shrink-0 accent-blue-600" type="checkbox"
                    checked={Boolean(item.checked)} disabled={!canEdit || busy}
                    onChange={() => void save(() => updateItem(item.id, { checked: !item.checked }))} />
                  <span className={`min-w-0 flex-1 break-words ${item.checked ? 'text-slate-500 line-through dark:text-slate-400' : ''}`}>
                    {item.title}
                  </span>
                  {item.quantity && <span className="max-w-[40%] break-words text-right text-sm text-slate-600 dark:text-slate-400">{item.quantity}</span>}
                </label>
                {canEdit && (
                  <div className="flex">
                    <button type="button" aria-label={`Edit ${item.title}`} title="Edit item"
                      className={actionStyle} disabled={busy} onClick={() => startEdit(item)}>
                      <Pencil aria-hidden="true" size={17} />
                    </button>
                    <button type="button" aria-label={`Delete ${item.title}`} title="Move to Trash"
                      className={`${actionStyle} hover:text-red-600 dark:hover:text-red-400`} disabled={busy}
                      onClick={() => removeItem(item)}>
                      <Trash2 aria-hidden="true" size={17} />
                    </button>
                  </div>
                )}
              </div>
            )}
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
        {notice && <p role="status" className="mb-3 text-sm text-slate-600 dark:text-slate-400">{notice}</p>}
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
