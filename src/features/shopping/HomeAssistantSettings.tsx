import { useState } from 'react';
import { apiCall } from '../../store/useKanbanStore';

export function HomeAssistantSettings({ boardId }: { boardId: string }) {
  const endpoint = `/api/projects/${encodeURIComponent(boardId)}/home-assistant`;
  const [writable, setWritable] = useState(false);
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);

  async function request(method: 'GET' | 'POST' | 'DELETE') {
    if (busy) return;
    setBusy(true);
    setError('');
    setCopied(false);
    try {
      const response = await apiCall(endpoint, { method, ...(method === 'POST' && { body: JSON.stringify({ writable }) }) });
      if (method === 'POST') {
        const data = await response.json();
        setToken(data.token);
        setEnabled(true);
      } else if (method === 'DELETE') {
        setToken('');
        setEnabled(false);
      } else {
        const data = await response.json();
        setEnabled(data.enabled);
      }
    } catch {
      setError('Could not update the Home Assistant settings. Try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <details className="rounded-lg border border-slate-200 px-3 pb-1 dark:border-slate-700"
      onToggle={(event) => { if (event.currentTarget.open && enabled === null) void request('GET'); }}>
      <summary className="min-h-11 cursor-pointer py-3 text-sm font-semibold">Home Assistant</summary>
      <p className="mb-3 text-sm text-slate-600 dark:text-slate-300">
        Pair this board with Home Assistant. Choose whether the new token can edit this list.
      </p>
      {enabled !== null && (
        <label className="mb-2 flex min-h-10 items-center gap-2 text-sm">
          <input type="checkbox" checked={writable} disabled={busy}
            onChange={(event) => setWritable(event.target.checked)} className="h-5 w-5 accent-blue-600" />
          Allow Home Assistant to edit this list with the new token
        </label>
      )}
      {enabled !== null && (
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => void request('POST')} disabled={busy}
            className="min-h-11 rounded-lg bg-blue-600 px-3 text-sm font-semibold text-white disabled:opacity-50">
            {enabled ? 'Replace token' : 'Generate token'}
          </button>
          {enabled && (
            <button type="button" onClick={() => void request('DELETE')} disabled={busy}
              className="min-h-11 rounded-lg px-3 text-sm font-semibold text-red-700 hover:bg-red-50 dark:text-red-300 dark:hover:bg-red-950">
              Revoke access
            </button>
          )}
        </div>
      )}
      {enabled && <p className="my-2 text-sm text-slate-600 dark:text-slate-300">
        Access is enabled. Replacing the token disconnects the previous connection.
      </p>}
      {token && (
        <div className="mb-3 mt-3">
          <label className="flex flex-col gap-1 text-sm">Integration token
            <input value={token} readOnly onFocus={(event) => event.currentTarget.select()}
              className="w-full rounded-md border border-slate-300 bg-transparent px-2 py-2 font-mono dark:border-slate-700" />
          </label>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
            Copy this token now. Kan-Do only displays it when it is created.
          </p>
          {navigator.clipboard && (
            <button type="button" onClick={async () => {
              try {
                await navigator.clipboard.writeText(token);
                setCopied(true);
                setError('');
              } catch {
                setError('Select the token and copy it manually.');
              }
            }} className="min-h-11 text-sm font-semibold text-blue-700 dark:text-blue-300">
              {copied ? 'Copied' : 'Copy token'}
            </button>
          )}
        </div>
      )}
      {busy && <p role="status" className="mt-2 text-sm">Updating…</p>}
      {error && <p role="alert" className="mt-2 text-sm text-red-700 dark:text-red-300">{error}</p>}
      {error && enabled === null && (
        <button type="button" disabled={busy} onClick={() => void request('GET')} className="min-h-11 text-sm font-semibold">Retry</button>
      )}
    </details>
  );
}
