import React, { useState } from 'react';
import { Attachment } from '../../../types';
import { Paperclip, FileText, Image as ImageIcon, Trash2, Download, Clock } from 'lucide-react';
import { apiCall } from '../../../store/useKanbanStore';
import { offlineDb } from '../../../store/offlineDb';

import { AttachmentDownload } from './AttachmentAccess';

interface AttachmentSectionProps {
  boardId: string;
  attachments: Attachment[];
  onAddAttachment: (attachment: Omit<Attachment, 'id' | 'createdAt'>) => void;
  onDeleteAttachment: (attachmentId: string) => void;
}

export const AttachmentSection: React.FC<AttachmentSectionProps> = ({
  attachments = [],
  boardId,
  onAddAttachment,
  onDeleteAttachment,
}) => {
  const [isDragging, setIsDragging] = useState(false);

  const handleFiles = (files: FileList | File[]) => {
    Array.from(files).forEach(async (file) => {
      if (!navigator.onLine) {
        // Queue file for later upload — store blob in IndexedDB
        const tempId = crypto.randomUUID();
        const tempUrl = `offline://${tempId}`;
        try {
          const buffer = await file.arrayBuffer();
          await offlineDb.fileCache.put({
            fileUrl: tempUrl,
            fileName: file.name,
            mimeType: file.type,
            fileSize: file.size,
            blob: buffer,
            cachedAt: new Date().toISOString(),
          });
          onAddAttachment({
            fileName: file.name,
            fileUrl: tempUrl,
            fileSize: file.size,
            mimeType: file.type,
          });
        } catch (err) {
          console.error('Failed to cache file for offline upload:', err);
          alert('Could not queue file for upload. Please try again.');
        }
        return;
      }

      const formData = new FormData();
      formData.append('file', file);
      try {
        const res = await apiCall(`/api/upload?boardId=${encodeURIComponent(boardId)}`, { method: 'POST', body: formData });
        if (!res.ok) throw new Error('Upload failed');
        const data = await res.json();
        onAddAttachment({
          fileName: data.fileName,
          fileUrl: data.fileUrl,
          fileSize: data.fileSize,
          mimeType: data.mimeType,
        });
      } catch (err) {
        console.error('File upload failed:', err);
        alert('Failed to upload file. Please try again.');
      }
    });
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files) handleFiles(e.target.files);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    if (e.dataTransfer.files) handleFiles(e.dataTransfer.files);
  };

  const isPending = (fileUrl: string) => fileUrl.startsWith('offline://');

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <label className="text-xs font-semibold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
          <Paperclip className="w-4 h-4" />
          Attachments ({attachments.length})
        </label>
      </div>

      {/* Drop Zone */}
      <div
        onDragOver={(e) => { e.preventDefault(); setIsDragging(true); }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={handleDrop}
        className={`border-2 border-dashed rounded-lg p-4 text-center transition-colors cursor-pointer ${
          isDragging
            ? 'border-blue-500 bg-blue-50 dark:bg-blue-950/30'
            : 'border-slate-300 dark:border-slate-700 hover:border-slate-400 dark:hover:border-slate-600 bg-slate-50 dark:bg-slate-900/50'
        }`}
      >
        <input
          type="file"
          multiple
          onChange={handleFileChange}
          className="hidden"
          id="file-upload"
        />
        <label htmlFor="file-upload" className="cursor-pointer block text-xs text-slate-600 dark:text-slate-400">
          <span className="font-semibold text-blue-600 dark:text-blue-400">Click to upload</span>
          {' '}or drag and drop files here
          {!navigator.onLine && (
            <span className="block mt-1 text-amber-600 dark:text-amber-400">
              Offline — files will upload when you sync
            </span>
          )}
        </label>
      </div>

      {/* Attachment List */}
      {attachments.length > 0 && (
        <div className="grid grid-cols-1 gap-2 max-h-40 overflow-y-auto pr-1">
          {attachments.map((file) => (
            <div
              key={file.id}
              className={`flex items-center justify-between p-2 rounded-md border text-xs shadow-xs ${
                isPending(file.fileUrl)
                  ? 'bg-amber-50 dark:bg-amber-950/20 border-amber-200 dark:border-amber-800'
                  : 'bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700'
              }`}
            >
              <div className="flex items-center gap-2.5 min-w-0">
                {isPending(file.fileUrl) ? (
                  <Clock className="w-4 h-4 text-amber-500 shrink-0" />
                ) : file.mimeType.startsWith('image/') ? (
                  <ImageIcon className="w-4 h-4 text-emerald-500 shrink-0" />
                ) : (
                  <FileText className="w-4 h-4 text-blue-500 shrink-0" />
                )}
                <div className="min-w-0">
                  <p className="font-medium text-slate-800 dark:text-slate-200 truncate">{file.fileName}</p>
                  <span className="text-[10px] text-slate-400">
                    {(file.fileSize / 1024).toFixed(1)} KB
                    {isPending(file.fileUrl) && (
                      <span className="ml-1 text-amber-600 dark:text-amber-400">· queued for upload</span>
                    )}
                  </span>
                </div>
              </div>

              <div className="flex items-center gap-1 shrink-0">
                {!isPending(file.fileUrl) && (
                  <AttachmentDownload
                    file={file}
                    className="p-1.5 text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 rounded transition-colors"
                    title="Download File"
                  >
                    <Download className="w-3.5 h-3.5" />
                  </AttachmentDownload>
                )}
                <button
                  type="button"
                  onClick={() => onDeleteAttachment(file.id)}
                  className="p-1.5 text-slate-400 hover:text-red-600 dark:hover:text-red-400 rounded transition-colors"
                  title="Delete File"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
