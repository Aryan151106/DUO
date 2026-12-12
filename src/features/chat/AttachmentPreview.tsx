import { DocumentViewer } from './DocumentViewer';
import React, { useState } from 'react';
import {
  Download,
  FileText,
  Play,
  ExternalLink,
  Paperclip,
} from 'lucide-react';
import type { FileAttachment } from '../../lib/attachments';
import { formatFileSize } from '../../lib/attachments';
import { soundEffects } from '../../lib/sound';
import { saveMediaToDevice } from '../../lib/saveMedia';
import { MediaViewerModal } from '../../components/MediaViewerModal';

interface AttachmentPreviewProps {
  attachments: FileAttachment[];
  compactTaskChip?: boolean;
  variant?: 'bubble' | 'gallery';
}

export const AttachmentPreview: React.FC<AttachmentPreviewProps> = ({
  attachments,
  compactTaskChip = false,
  variant = 'bubble',
}) => {
  const [documentFile, setDocumentFile] = useState<FileAttachment | null>(null);
  const [viewerIndex, setViewerIndex] = useState<number | null>(null);
  const [failedImages, setFailedImages] = useState<Record<string, boolean>>({});

  const viewableMedia = attachments.filter((a) => a.type === 'image' || a.type === 'video');
  const images = attachments.filter((a) => a.type === 'image');
  const videos = attachments.filter((a) => a.type === 'video');
  const docs = attachments.filter((a) => a.type === 'document');

  const openViewerForAttachment = (attachmentId: string) => {
    soundEffects.playPop();
    const idx = viewableMedia.findIndex((m) => m.id === attachmentId);
    setViewerIndex(idx >= 0 ? idx : 0);
  };

  const handleDownload = async (att: FileAttachment) => {
    soundEffects.playPop();
    await saveMediaToDevice(att.url, {
      fileName: att.fileName,
      mimeType: att.mimeType,
    });
  };

  if (attachments.length === 0) return null;

  // Compact chip mode for tasks
  if (compactTaskChip) {
    return (
      <div className="flex flex-wrap items-center gap-1.5 mt-2">
        <button
          type="button"
          onClick={() => {
            if (viewableMedia.length > 0) {
              soundEffects.playPop();
              setViewerIndex(0);
            }
          }}
          className="inline-flex items-center gap-1.5 px-2.5 py-1 min-h-[36px] rounded-xl bg-[var(--surface-2)] hover:bg-[var(--surface)] text-[var(--text)] border-2 border-[var(--border)] text-[11px] font-ui font-semibold shadow-xs cursor-pointer transition-colors"
        >
          <Paperclip className="w-3.5 h-3.5" />
          <span>
            {attachments.length} Attachment{attachments.length > 1 ? 's' : ''}
          </span>
        </button>

        {/* Mini thumbnails for visual preview */}
        {viewableMedia.slice(0, 3).map((media) => (
          <button
            key={media.id}
            type="button"
            onClick={() => openViewerForAttachment(media.id)}
            className="w-7 h-7 rounded-lg overflow-hidden border border-[var(--border)] cursor-pointer hover:scale-105 transition-transform relative bg-black/10 shrink-0"
            aria-label={`Open ${media.fileName}`}
          >
            {media.type === 'video' ? (
              <div className="w-full h-full bg-black/80 flex items-center justify-center text-white">
                <Play className="w-3 h-3 fill-current ml-0.5" />
              </div>
            ) : (
              <img
                src={media.thumbnailUrl || media.url}
                alt={media.fileName}
                className="w-full h-full object-cover"
                loading="lazy"
              />
            )}
          </button>
        ))}

        {/* Full-Screen Media Viewer */}
        <MediaViewerModal
          isOpen={viewerIndex !== null}
          onClose={() => setViewerIndex(null)}
          items={viewableMedia}
          initialIndex={viewerIndex ?? 0}
        />
      </div>
    );
  }

  const isGallery = variant === 'gallery';

  return (
    <div className={`min-w-0 w-full space-y-2 ${isGallery ? 'w-full' : 'chat-files'}`}>
      {/* 1. Images Grid */}
      {images.length > 0 && (
        <div
          className={`overflow-hidden ${
            isGallery
              ? 'grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-3 w-full'
              : `grid gap-1.5 rounded-2xl ${
                  images.length === 1
                    ? 'grid-cols-1'
                    : images.length === 2
                    ? 'grid-cols-2'
                    : 'grid-cols-2'
                }`
          }`}
        >
          {(isGallery ? images : images.slice(0, 4)).map((img, idx) => {
            const isFourthAndMore = !isGallery && idx === 3 && images.length > 4;
            const extraCount = images.length - 4;
            const isFailed = failedImages[img.id];

            return (
              <button
                type="button"
                key={img.id}
                onClick={() => {
                  if (isFailed) {
                    setFailedImages(prev => ({ ...prev, [img.id]: false }));
                    return;
                  }
                  openViewerForAttachment(img.id);
                }}
                aria-label={isFailed ? `Retry ${img.fileName}` : `View photo attachment ${img.fileName}`}
                data-single={!isGallery && images.length === 1} className="w-full text-left p-0 relative aspect-square overflow-hidden bg-[var(--surface-2)] cursor-pointer group rounded-2xl border-2 border-[var(--border)] shadow-xs hover:border-[var(--partner-a)] transition-all min-h-[44px] focus:outline-hidden focus:ring-2 focus:ring-[var(--partner-a)]"
              >
                {isFailed ? (
                  <div className="w-full h-full flex flex-col items-center justify-center p-2 text-center bg-[var(--surface-2)]">
                    <span className="text-base select-none">📷</span>
                    <span className="font-ui text-[10px] text-[var(--text-muted)] mt-1 font-semibold">Failed to load</span>
                    <span className="text-xs font-semibold underline">Retry</span>
                  </div>
                ) : (
                  <img
                    src={!isGallery && images.length === 1 ? img.url : img.thumbnailUrl || img.url}
                    alt={img.fileName}
                    className="w-full h-full object-cover transition-transform group-hover:scale-105"
                    loading="lazy"
                    onError={event => {
                      if (event.currentTarget.getAttribute('src') !== img.url) event.currentTarget.src = img.url;
                      else setFailedImages(prev => ({ ...prev, [img.id]: true }));
                    }}
                  />
                )}

                {!isFailed && isFourthAndMore && (
                  <div className="absolute inset-0 bg-black/60 flex items-center justify-center text-white font-chunky text-xl font-bold">
                    +{extraCount}
                  </div>
                )}
              </button>
            );
          })}
        </div>
      )}

      {/* 2. Videos List - Opens in Full-Screen Media Viewer Shell */}
      {videos.length > 0 && (
        <div className={isGallery ? 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 w-full' : 'space-y-2'}>
          {videos.map((vid) => (
            <button
              type="button"
              key={vid.id}
              onClick={() => openViewerForAttachment(vid.id)}
              aria-label={`Play video attachment ${vid.fileName}`}
              className={`w-full text-left p-0 relative rounded-2xl overflow-hidden bg-black border-2 border-[var(--border)] shadow-xs cursor-pointer group transition-transform hover:scale-[1.01] focus:outline-hidden focus:ring-2 focus:ring-[var(--partner-a)] ${
                isGallery ? 'w-full aspect-video' : 'w-full aspect-video'
              }`}
            >
              {vid.thumbnailUrl ? (
                <img
                  src={vid.thumbnailUrl}
                  alt={vid.fileName}
                  className="w-full h-full object-cover opacity-80 group-hover:opacity-90 transition-opacity"
                  loading="lazy"
                />
              ) : (
                <div className="w-full h-full bg-[var(--surface-2)] flex items-center justify-center" />
              )}

              {/* Big Play Button Badge */}
              <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
                <div className="w-12 h-12 rounded-2xl bg-[var(--accent)] text-stone-950 border-2 border-[var(--border)] flex items-center justify-center shadow-[0_3px_0_var(--shadow-color)] group-hover:scale-110 transition-transform">
                  <Play className="w-5 h-5 fill-current ml-0.5" />
                </div>
              </div>

              {/* Video metadata chip */}
              <div className="absolute bottom-2 left-2 px-2.5 py-1 rounded-xl bg-black/75 backdrop-blur-xs text-white font-numeric text-[11px] font-semibold border border-white/20">
                {formatFileSize(vid.size)}
              </div>

              <div className="absolute top-2 right-2 px-2 py-0.5 rounded-lg bg-black/60 text-white/90 text-[10px] font-ui font-bold">
                Tap to play
              </div>
            </button>
          ))}
        </div>
      )}

      {/* 3. Documents Cards */}
      {docs.length > 0 && (
        <div className={isGallery ? 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 w-full' : 'space-y-2'}>
          {docs.map((doc) => (
            <div
              key={doc.id}
              className={`flex items-center chat-document min-w-0 justify-between gap-2 p-2 rounded-2xl bg-[var(--surface-2)] hover:bg-[var(--surface-2)]/80 text-[var(--text)] border-2 border-[var(--border)] shadow-xs transition-colors ${
                isGallery ? 'w-full' : 'max-w-sm'
              }`}
            >
              <button type="button" onClick={() => setDocumentFile(doc)} className="flex items-center gap-2.5 min-w-0 text-left">
                <div className="w-10 h-10 min-w-[40px] rounded-xl bg-[var(--accent)]/30 text-[var(--text)] border border-[var(--border)] flex items-center justify-center shrink-0">
                  <FileText className="w-4 h-4 stroke-[2.2]" />
                </div>
                <div className="min-w-0" title={doc.fileName}>
                  <h5 className="font-ui font-semibold text-xs line-clamp-2 [overflow-wrap:anywhere]">{doc.fileName}</h5>
                  <span className="font-numeric text-[10px] text-[var(--text-muted)]">
                    {formatFileSize(doc.size)}
                  </span>
                </div>
              </button>
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => handleDownload(doc)}
                  title="Download file"
                  aria-label={`Download ${doc.fileName}`}
                  className="p-2 min-w-[40px] min-h-[40px] rounded-xl hover:bg-[var(--surface)] text-[var(--text)] border border-[var(--border)] cursor-pointer flex items-center justify-center transition-colors"
                >
                  <Download className="w-4 h-4" />
                </button>
                <button type="button" onClick={() => setDocumentFile(doc)}
                  title="Open file"
                  aria-label={`Open ${doc.fileName}`}
                  className="p-2 min-w-[40px] min-h-[40px] rounded-xl hover:bg-[var(--surface)] text-[var(--text)] border border-[var(--border)] cursor-pointer inline-flex items-center justify-center transition-colors"
                >
                  <ExternalLink className="w-4 h-4" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {documentFile && <DocumentViewer file={documentFile} onClose={() => setDocumentFile(null)} />}
      <MediaViewerModal
        isOpen={viewerIndex !== null}
        onClose={() => setViewerIndex(null)}
        items={viewableMedia}
        initialIndex={viewerIndex ?? 0}
      />
    </div>
  );
};
