import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Download, X } from 'lucide-react';
import { formatFileSize, type FileAttachment } from '../../lib/attachments';
import { saveMediaToDevice } from '../../lib/saveMedia';

interface Props {
  file: FileAttachment;
  onClose: () => void;
}

export function DocumentViewer({ file, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [preview, setPreview] = useState<{ text?: string; pdf?: string; error?: string }>({});

  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    const controller = new AbortController();
    let url = '';
    async function load() {
      const pdf = file.mimeType === 'application/pdf';
      if (!pdf && (!['text/plain', 'text/csv'].includes(file.mimeType) || file.size > 1024 * 1024)) {
        setPreview({ error: 'Download this file to view it in a compatible app.' });
        return;
      }
      const response = await fetch(file.url, { signal: controller.signal });
      if (!response.ok) throw new Error('Unavailable');
      const blob = await response.blob();
      if (controller.signal.aborted) return;
      if (pdf) {
        url = URL.createObjectURL(blob.slice(0, blob.size, 'application/pdf'));
        setPreview({ pdf: url });
      } else {
        setPreview({ text: await blob.text() });
      }
    }
    load().catch(() => {
      if (!controller.signal.aborted) setPreview({ error: 'Preview unavailable. Try downloading the file.' });
    });
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
      element.close();
    };
  }, [file.mimeType, file.url, file.size]);

  return createPortal(
    <dialog ref={dialog} aria-label="Document viewer" onCancel={onClose}
      onClick={event => { event.stopPropagation(); if (event.target === event.currentTarget) onClose(); }}
      onPointerDown={event => event.stopPropagation()}
      className="m-auto w-[94vw] max-w-3xl max-h-[90dvh] p-0 rounded-2xl border-2 border-[var(--border)] bg-[var(--surface)] text-[var(--text)] backdrop:bg-black/75">
      <header className="flex items-center gap-2 p-3">
        <div className="flex-1 min-w-0">
          <h3 className="font-ui text-sm [overflow-wrap:anywhere]">{file.fileName}</h3>
          <span className="text-xs text-[var(--text-muted)]">{formatFileSize(file.size)}</span>
        </div>
        <button type="button" className="p-3" aria-label="Download document"
          onClick={() => saveMediaToDevice(file.url, { fileName: file.fileName, mimeType: file.mimeType })}><Download size={20} /></button>
        <button type="button" className="p-3" aria-label="Close document" onClick={onClose}><X size={20} /></button>
      </header>
      {preview.pdf ? <iframe title={file.fileName} src={preview.pdf} className="block w-full h-[68dvh] bg-white" /> :
        <pre className="p-4 max-h-[65dvh] overflow-auto whitespace-pre-wrap [overflow-wrap:anywhere] bg-[var(--surface-2)] text-sm">{preview.text ?? preview.error ?? 'Loading…'}</pre>}
    </dialog>, document.body
  );
}
