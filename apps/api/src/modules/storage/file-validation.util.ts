import { BadRequestException } from '@nestjs/common';
import path from 'node:path';

export const ALLOWED_UPLOAD_MIME_TYPES = new Set([
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/webp',
]);

export const MIME_TYPE_EXTENSIONS: Record<
  string,
  { canonical: string; allowed: ReadonlySet<string> }
> = {
  'application/pdf': { canonical: '.pdf', allowed: new Set(['.pdf']) },
  'image/png': { canonical: '.png', allowed: new Set(['.png']) },
  'image/jpeg': { canonical: '.jpg', allowed: new Set(['.jpg', '.jpeg']) },
  'image/webp': { canonical: '.webp', allowed: new Set(['.webp']) },
};

export const MAX_MULTIPART_BUFFER_BYTES = 25 * 1024 * 1024;

/**
 * Verifies magic bytes against declared MIME type and filename extension so
 * spoofed extensions or dangerous SVG/HTML/script files are rejected on the server.
 */
export function detectSafeMimeType(buffer: Buffer): string | null {
  if (buffer.length >= 4 && buffer.subarray(0, 4).toString('ascii') === '%PDF') {
    return 'application/pdf';
  }
  if (
    buffer.length >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47
  ) {
    return 'image/png';
  }
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }
  return null;
}

export function inferMimeTypeFromKey(storageKey: string): string {
  const ext = path.posix.extname(storageKey.toLowerCase());
  switch (ext) {
    case '.pdf':
      return 'application/pdf';
    case '.png':
      return 'image/png';
    case '.jpg':
    case '.jpeg':
      return 'image/jpeg';
    case '.webp':
      return 'image/webp';
    default:
      return 'application/octet-stream';
  }
}

export function sanitizeOriginalFileName(name: string): string {
  return name.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 180) || 'document';
}

export function validateUploadedFile(
  file: { buffer: Buffer; originalname: string; mimetype?: string; size: number } | undefined,
  maxBytes: number,
): { safeName: string; verifiedMimeType: string; extension: string; sizeBytes: number } {
  if (!file || !file.buffer || file.size === 0) {
    throw new BadRequestException({
      code: 'FILE_REQUIRED',
      message: 'A non-empty file upload is required.',
    });
  }
  if (file.size > maxBytes) {
    throw new BadRequestException({
      code: 'FILE_TOO_LARGE',
      message: `File exceeds maximum allowed size of ${maxBytes} bytes.`,
    });
  }

  const verifiedMimeType = detectSafeMimeType(file.buffer);
  if (!verifiedMimeType || !ALLOWED_UPLOAD_MIME_TYPES.has(verifiedMimeType)) {
    throw new BadRequestException({
      code: 'UNSUPPORTED_FILE_TYPE',
      message: 'Only PDF, PNG, JPEG, and WEBP files are permitted.',
    });
  }

  const meta = MIME_TYPE_EXTENSIONS[verifiedMimeType]!;
  const safeName = sanitizeOriginalFileName(file.originalname);
  const ext = path.posix.extname(safeName).toLowerCase();
  if (ext && !meta.allowed.has(ext)) {
    throw new BadRequestException({
      code: 'FILE_EXTENSION_MISMATCH',
      message: `File extension ${ext} does not match detected file signature (${verifiedMimeType}).`,
    });
  }

  if (file.mimetype) {
    const declared = file.mimetype.toLowerCase().trim();
    const normalizedDeclared = declared === 'image/jpg' ? 'image/jpeg' : declared;
    if (
      normalizedDeclared !== 'application/octet-stream' &&
      normalizedDeclared !== verifiedMimeType
    ) {
      throw new BadRequestException({
        code: 'FILE_MIME_MISMATCH',
        message: `Declared MIME type (${file.mimetype}) does not match detected file signature.`,
      });
    }
  }

  return {
    safeName,
    verifiedMimeType,
    extension: meta.canonical,
    sizeBytes: file.size,
  };
}
