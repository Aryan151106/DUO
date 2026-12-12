/**
 * Secure attachment processing, client-side compression, validation,
 * and Firebase/local storage handling for Duo.
 */
import { getStorage, ref, uploadBytesResumable, getDownloadURL, deleteObject } from 'firebase/storage';
import { app } from './firebase';
import { isCloudStorageAvailable, blobToDataUrl } from './storageService';

export type AttachmentType = 'image' | 'video' | 'document';

export interface FileAttachment {
  id: string;
  type: AttachmentType;
  path: string;
  thumbnailPath?: string;
  url: string;
  thumbnailUrl?: string;
  fileName: string;
  mimeType: string;
  size: number;
  width?: number;
  height?: number;
  uploadedBy: string;
  createdAt: string;
}

export interface PendingUpload {
  file: File;
  id: string;
  previewUrl: string;
  thumbnailUrl?: string;
  type: AttachmentType;
  fileName: string;
  size: number;
  progress: number;
  status: 'pending' | 'uploading' | 'completed' | 'error';
  error?: string;
  originalQuality?: boolean;
}

const BLOCKED_EXTENSIONS = new Set([
  'exe', 'bat', 'sh', 'apk', 'cmd', 'com', 'vbs', 'msi', 'bin', 'ps1', 'jar'
]);

export const MAX_VIDEO_SIZE_BYTES = 100 * 1024 * 1024; // 100 MB
export const MAX_DOCUMENT_SIZE_BYTES = 50 * 1024 * 1024; // 50 MB
export const MAX_IMAGE_SIZE_BYTES = 25 * 1024 * 1024; // 25 MB

/**
 * Validate a file before processing.
 * Throws or returns an error string if invalid.
 */
export function validateAttachmentFile(file: File): { valid: boolean; error?: string } {
  const parts = file.name.split('.');
  const ext = parts.length > 1 ? parts.pop()!.toLowerCase() : '';

  if (BLOCKED_EXTENSIONS.has(ext)) {
    return {
      valid: false,
      error: `Executables and scripts (.${ext}) are blocked for security.`,
    };
  }

  const type = getAttachmentType(file);

  if (type === 'image' && file.size > MAX_IMAGE_SIZE_BYTES) {
    return { valid: false, error: 'Choose an image up to 25 MB.' };
  }

  if (type === 'video' && file.size > MAX_VIDEO_SIZE_BYTES) {
    return {
      valid: false,
      error: `Video exceeds the 100 MB limit (${(file.size / (1024 * 1024)).toFixed(1)} MB).`,
    };
  }

  if (type === 'document' && file.size > MAX_DOCUMENT_SIZE_BYTES) {
    return {
      valid: false,
      error: `Document exceeds the 50 MB limit (${(file.size / (1024 * 1024)).toFixed(1)} MB).`,
    };
  }

  return { valid: true };
}

export function getAttachmentType(file: File): AttachmentType {
  if (file.type.startsWith('image/')) return 'image';
  if (file.type.startsWith('video/')) return 'video';
  return 'document';
}

/**
 * Sanitize filename to prevent directory traversal or script injection.
 */
export function sanitizeFileName(name: string): string {
  return name.replace(/[^a-zA-Z0-9._-]/g, '_');
}

/**
 * Compress an image on device to max 1600px dimension and ~0.8 quality.
 */
export async function compressImage(
  file: File,
  quality: number = 0.8,
  maxDimension: number = 1600
): Promise<Blob> {
  return new Promise((resolve, reject) => {
    // If it's a GIF or SVG, don't compress
    if (file.type === 'image/gif' || file.type === 'image/svg+xml') {
      resolve(file);
      return;
    }

    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Failed to read image file'));
    reader.onload = (e) => {
      const img = new Image();
      img.onerror = () => reject(new Error('Failed to load image for compression'));
      img.onload = () => {
        let width = img.width;
        let height = img.height;

        if (width > maxDimension || height > maxDimension) {
          if (width > height) {
            height = Math.round((height * maxDimension) / width);
            width = maxDimension;
          } else {
            width = Math.round((width * maxDimension) / height);
            height = maxDimension;
          }
        }

        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(file);
          return;
        }

        ctx.drawImage(img, 0, 0, width, height);
        canvas.toBlob(
          (blob) => {
            if (blob && blob.size < file.size) {
              resolve(blob);
            } else {
              resolve(file); // keep original if compression didn't save space
            }
          },
          'image/jpeg',
          quality
        );
      };
      img.src = e.target?.result as string;
    };
    reader.readAsDataURL(file);
  });
}

/**
 * Generate lightweight image thumbnail blob (max 320px, ~15KB JPEG).
 */
export async function createImageThumbnail(
  file: File,
  maxDimension: number = 320,
  quality: number = 0.6
): Promise<Blob> {
  return new Promise((resolve) => {
    if (file.type === 'image/svg+xml') {
      resolve(file);
      return;
    }
    const reader = new FileReader();
    reader.onerror = () => resolve(file);
    reader.onload = (e) => {
      const img = new Image();
      img.onerror = () => resolve(file);
      img.onload = () => {
        let width = img.width;
        let height = img.height;
        if (width > maxDimension || height > maxDimension) {
          if (width > height) {
            height = Math.round((height * maxDimension) / width);
            width = maxDimension;
          } else {
            width = Math.round((width * maxDimension) / height);
            height = maxDimension;
          }
        }
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, width);
        canvas.height = Math.max(1, height);
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(file);
          return;
        }
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        canvas.toBlob(
          (blob) => resolve(blob || file),
          'image/jpeg',
          quality
        );
      };
      img.src = e.target?.result as string;
    };
    reader.readAsDataURL(file);
  });
}

/**
 * Capture lightweight thumbnail blob from video file (first frame around 0.5s).
 */
export async function generateVideoThumbnailBlob(file: File): Promise<Blob | null> {
  return new Promise((resolve) => {
    const video = document.createElement('video');
    video.preload = 'metadata';
    video.muted = true;
    video.playsInline = true;

    const fileUrl = URL.createObjectURL(file);
    video.src = fileUrl;

    const cleanup = () => {
      URL.revokeObjectURL(fileUrl);
      video.remove();
    };

    video.onloadeddata = () => {
      video.currentTime = Math.min(0.5, video.duration / 2 || 0.1);
    };

    video.onseeked = () => {
      try {
        const canvas = document.createElement('canvas');
        const width = Math.min(480, video.videoWidth || 320);
        const height = Math.round(width * ((video.videoHeight || 240) / (video.videoWidth || 320)));
        canvas.width = Math.max(1, width);
        canvas.height = Math.max(1, height);
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
          canvas.toBlob(
            (blob) => {
              cleanup();
              resolve(blob);
            },
            'image/jpeg',
            0.65
          );
          return;
        }
      } catch {
        // Ignored
      }
      cleanup();
      resolve(null);
    };

    video.onerror = () => {
      cleanup();
      resolve(null);
    };

    setTimeout(() => {
      cleanup();
      resolve(null);
    }, 4000);
  });
}

export async function generateVideoThumbnail(file: File): Promise<string> {
  const blob = await generateVideoThumbnailBlob(file);
  if (!blob) return '';
  return URL.createObjectURL(blob);
}

/**
 * Format bytes to readable string (e.g. "4.2 MB", "850 KB").
 */
export function formatFileSize(bytes: number): string {
  if (bytes === 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(1))} ${sizes[i]}`;
}

export interface UploadAttachmentOptions {
  localOnly?: boolean;
  originalQuality?: boolean;
  onProgress?: (pct: number) => void;
  signal?: AbortSignal;
  timeoutMs?: number;
  inactivityTimeoutMs?: number;
}

/**
 * Format Storage error codes to user-friendly, actionable messages.
 */
export function getFriendlyStorageErrorMessage(err: any): string {
  if (!err) return 'Upload failed. Please try again.';
  const code = err.code || '';
  const msg = err.message || '';

  if (code === 'storage/canceled' || msg.includes('cancelled')) {
    return 'Upload was cancelled.';
  }
  if (code === 'storage/quota-exceeded') {
    return 'Storage quota exceeded. Please free up space or contact support.';
  }
  if (code === 'storage/unauthenticated' || code === 'storage/unauthorized') {
    return 'Permission denied. Please ensure you are logged in and try again.';
  }
  if (code === 'storage/retry-limit-exceeded' || msg.includes('timeout') || msg.includes('stalled')) {
    return msg || 'Network timeout. Tap retry to continue uploading.';
  }
  if (code === 'storage/unknown' || msg.includes('network') || msg.includes('Failed to fetch')) {
    return 'Network connection interrupted. Tap retry to continue.';
  }
  return msg || 'Upload interrupted. Tap retry to continue.';
}

/**
 * Upload an attachment to Firebase Storage (with demo/offline fallback).
 */
export async function uploadAttachment(
  spaceId: string,
  folder: 'chat' | 'tasks',
  parentId: string,
  file: File,
  uploadedBy: string,
  options?: UploadAttachmentOptions
): Promise<FileAttachment> {
  options?.signal?.throwIfAborted();
  const type = getAttachmentType(file);
  const sanitized = sanitizeFileName(file.name);
  const fileId = `att-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
  const storagePath = `spaces/${spaceId}/${folder}/${parentId}/${fileId}-${sanitized}`;
  const thumbnailPath = `spaces/${spaceId}/${folder}/${parentId}/${fileId}-thumb.jpg`;

  let processedBlob: Blob = file;
  let thumbBlob: Blob | null = null;

  if (type === 'image') {
    if (!options?.originalQuality && file.size > 300 * 1024) {
      try {
        processedBlob = await compressImage(file, 0.8, 1600);
      } catch {
        processedBlob = file;
      }
    }
    // Thumbnail generation is strictly optional and must never fail original media upload
    try {
      thumbBlob = await createImageThumbnail(file, 320, 0.6);
    } catch (e) {
      console.warn('[Attachments] Optional image thumbnail generation skipped:', e);
    }
  } else if (type === 'video') {
    // Video thumbnail generation is strictly optional and must never fail original media upload
    try {
      thumbBlob = await generateVideoThumbnailBlob(file);
    } catch (e) {
      console.warn('[Attachments] Optional video thumbnail generation skipped:', e);
    }
  }

  options?.signal?.throwIfAborted();
  // 1. Attempt Firebase Storage upload if configured
  if (!options?.localOnly && isCloudStorageAvailable()) {
    try {
      const storage = getStorage(app);
      const storageRef = ref(storage, storagePath);
      const uploadTask = uploadBytesResumable(storageRef, processedBlob, {
        contentType: processedBlob.type || file.type || 'application/octet-stream',
        cacheControl: 'public,max-age=31536000,immutable',
      });

      const startTime = Date.now();
      const totalTimeoutMs = options?.timeoutMs || 180000; // 3 minutes total
      const inactivityTimeoutMs = options?.inactivityTimeoutMs || 45000; // 45s without progress

      let lastProgressTime = Date.now();
      let lastBytesTransferred = 0;
      let checkInterval: any = null;

      const cleanupTimers = () => {
        if (checkInterval) {
          clearInterval(checkInterval);
          checkInterval = null;
        }
      };

      const fileAttachment = await new Promise<FileAttachment>((resolve, reject) => {
        if (options?.signal?.aborted) {
          try {
            uploadTask.cancel();
          } catch {}
          reject(new Error('Upload was cancelled.'));
          return;
        }

        const onAbort = () => {
          try {
            uploadTask.cancel();
          } catch {}
          cleanupTimers();
          reject(new Error('Upload was cancelled.'));
        };

        options?.signal?.addEventListener('abort', onAbort, { once: true });

        // Activity monitor: check progress every 3s
        checkInterval = setInterval(() => {
          const now = Date.now();
          if (now - lastProgressTime > inactivityTimeoutMs) {
            cleanupTimers();
            try {
              uploadTask.cancel();
            } catch {}
            reject(
              new Error(
                'Upload stalled: no data transferred for 45s. Tap retry to resume.'
              )
            );
          } else if (now - startTime > totalTimeoutMs) {
            cleanupTimers();
            try {
              uploadTask.cancel();
            } catch {}
            reject(
              new Error(
                'Upload timed out after 3 minutes. Tap retry to continue.'
              )
            );
          }
        }, 3000);

        uploadTask.on(
          'state_changed',
          (snapshot) => {
            if (snapshot.bytesTransferred > lastBytesTransferred) {
              lastBytesTransferred = snapshot.bytesTransferred;
              lastProgressTime = Date.now();
            }
            if (snapshot.totalBytes > 0) {
              const progress = Math.round(
                (snapshot.bytesTransferred / snapshot.totalBytes) * 100
              );
              options?.onProgress?.(progress);
            }
          },
          (error) => {
            cleanupTimers();
            options?.signal?.removeEventListener('abort', onAbort);
            reject(new Error(getFriendlyStorageErrorMessage(error)));
          },
          async () => {
            cleanupTimers();
            options?.signal?.removeEventListener('abort', onAbort);
            try {
              const downloadUrl = await getDownloadURL(uploadTask.snapshot.ref);
              if (!downloadUrl) {
                reject(
                  new Error('Upload finished but could not retrieve download URL.')
                );
                return;
              }
              resolve({
                id: fileId,
                type,
                path: storagePath,
                url: downloadUrl,
                fileName: sanitized,
                mimeType: processedBlob.type || file.type || 'application/octet-stream',
                size: processedBlob.size,
                uploadedBy,
                createdAt: new Date().toISOString(),
              });
            } catch (err: any) {
              reject(new Error(getFriendlyStorageErrorMessage(err)));
            }
          }
        );
      });

      // Upload thumbnail blob if generated (strictly optional, does not block main upload)
      if (thumbBlob) {
        try {
          const thumbRef = ref(storage, thumbnailPath);
          await uploadBytesResumable(thumbRef, thumbBlob, {
            contentType: 'image/jpeg',
            cacheControl: 'public,max-age=31536000,immutable',
          });
          const thumbDownloadUrl = await getDownloadURL(thumbRef);
          if (thumbDownloadUrl) {
            fileAttachment.thumbnailUrl = thumbDownloadUrl;
            fileAttachment.thumbnailPath = thumbnailPath;
          }
        } catch (thumbErr) {
          console.warn('[Attachments] Optional thumbnail upload warning:', thumbErr);
        }
      }

      return fileAttachment;
    } catch (storageErr: any) {
      console.error('[Attachments] Firebase Storage upload error:', storageErr);
      // Do not silently switch to inline Firestore data URL for ordinary upload failures
      throw storageErr instanceof Error
        ? storageErr
        : new Error(getFriendlyStorageErrorMessage(storageErr));
    }
  }

  // 2. High-speed Direct Inline Media Fallback (ONLY used if Cloud Storage is explicitly unprovisioned/disabled)
  options?.onProgress?.(30);
  let inlineBlob = processedBlob;
  if (type === 'image' && !options?.originalQuality) {
    if (inlineBlob.size > 350 * 1024) {
      try {
        inlineBlob = await compressImage(file, 0.72, 1280);
      } catch {}
    }
    if (inlineBlob.size > 400 * 1024) {
      try {
        inlineBlob = await compressImage(file, 0.62, 1024);
      } catch {}
    }
  }
  if (inlineBlob.size > 700 * 1024) {
    throw new Error(
      `Direct upload without Cloud Storage requires files under 700KB (current: ${(inlineBlob.size / 1024).toFixed(0)}KB). Please use a shorter clip or configure Firebase Cloud Storage.`
    );
  }

  options?.onProgress?.(70);
  const dataUrl = await blobToDataUrl(inlineBlob);
  let thumbUrl: string | undefined = undefined;
  if (thumbBlob) {
    try {
      thumbUrl = await blobToDataUrl(thumbBlob);
    } catch {}
  }

  options?.onProgress?.(100);

  return {
    id: fileId,
    type,
    path: `inline/${fileId}`,
    url: dataUrl,
    thumbnailUrl: thumbUrl,
    fileName: sanitized,
    mimeType: inlineBlob.type || file.type || 'application/octet-stream',
    size: inlineBlob.size,
    uploadedBy,
    createdAt: new Date().toISOString(),
  };
}

/**
 * Delete a stored file from Firebase Storage.
 */
export async function deleteAttachmentFile(storagePath: string): Promise<void> {
  if (storagePath.startsWith('inline/')) return;
  try {
    const storage = getStorage(app);
    const storageRef = ref(storage, storagePath);
    await deleteObject(storageRef);
  } catch (err) {
    console.warn('Could not delete storage object:', err);
  }
}
