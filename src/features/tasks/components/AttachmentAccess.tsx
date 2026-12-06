import { useEffect, useState, type ButtonHTMLAttributes } from 'react';
import { apiCall } from '../../../store/useKanbanStore';
import type { Attachment } from '../../../types';

async function loadAttachment(file: Attachment, signal?: AbortSignal) {
  const path = /^\/uploads\/([a-zA-Z0-9._-]+)$/.exec(file.fileUrl);
  if (!path) throw new Error('Attachment unavailable');
  const response = await apiCall(`/api/files/${encodeURIComponent(path[1])}`, { signal });
  return response.blob();
}

type DownloadProps = ButtonHTMLAttributes<HTMLButtonElement> & { file: Attachment };

export function AttachmentDownload({ file, ...props }: DownloadProps) {
  async function download() {
    try {
      const blob = await loadAttachment(file);
      const url = URL.createObjectURL(new Blob([blob], { type: 'application/octet-stream' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = file.fileName;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      alert('This attachment could not be downloaded.');
    }
  }

  return <button {...props} type="button" onClick={() => void download()} />;
}

export function AttachmentImage({ file }: { file: Attachment }) {
  const [state, setState] = useState<{ fileUrl: string; preview: string | null }>();
  useEffect(() => {
    const controller = new AbortController();
    let preview: string | undefined;
    void loadAttachment(file, controller.signal).then((blob) => {
      if (controller.signal.aborted) return;
      const safeTypes = ['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/avif'];
      if (!safeTypes.includes(blob.type)) throw new Error('Preview unavailable');
      preview = URL.createObjectURL(blob);
      setState({ fileUrl: file.fileUrl, preview });
    }).catch(() => {
      if (!controller.signal.aborted) setState({ fileUrl: file.fileUrl, preview: null });
    });
    return () => {
      controller.abort();
      if (preview) URL.revokeObjectURL(preview);
    };
  }, [file]);

  if (state?.fileUrl !== file.fileUrl) return <p>Loading preview…</p>;
  if (!state.preview) return <p>Preview unavailable.</p>;
  return <img src={state.preview} alt={file.fileName} className="max-h-40 object-contain rounded" />;
}
