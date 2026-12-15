import { BadRequestException } from '@nestjs/common';
import { inferMimeTypeFromKey, validateUploadedFile } from './file-validation.util';

describe('file-validation.util', () => {
  it('accepts valid PDF, PNG, JPEG, and WEBP magic bytes', () => {
    const pdfBuf = Buffer.from('%PDF-1.7 sample pdf content');
    const pdfRes = validateUploadedFile(
      {
        buffer: pdfBuf,
        originalname: 'Offer Letter (2026).pdf',
        mimetype: 'application/pdf',
        size: pdfBuf.length,
      },
      1024 * 1024,
    );
    expect(pdfRes.verifiedMimeType).toBe('application/pdf');
    expect(pdfRes.extension).toBe('.pdf');
    expect(pdfRes.safeName).toBe('Offer_Letter__2026_.pdf');

    const pngBuf = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const pngRes = validateUploadedFile(
      { buffer: pngBuf, originalname: 'id.png', mimetype: 'image/png', size: pngBuf.length },
      1024 * 1024,
    );
    expect(pngRes.verifiedMimeType).toBe('image/png');
    expect(pngRes.extension).toBe('.png');

    const jpgBuf = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
    const jpgRes = validateUploadedFile(
      { buffer: jpgBuf, originalname: 'receipt.jpeg', mimetype: 'image/jpeg', size: jpgBuf.length },
      1024 * 1024,
    );
    expect(jpgRes.verifiedMimeType).toBe('image/jpeg');
    expect(jpgRes.extension).toBe('.jpg');

    const webpBuf = Buffer.from('RIFF\x00\x00\x00\x00WEBP');
    const webpRes = validateUploadedFile(
      { buffer: webpBuf, originalname: 'scan.webp', mimetype: 'image/webp', size: webpBuf.length },
      1024 * 1024,
    );
    expect(webpRes.verifiedMimeType).toBe('image/webp');
    expect(webpRes.extension).toBe('.webp');
  });

  it('rejects HTML/SVG/script content even with .pdf extension', () => {
    const xssBuf = Buffer.from('<svg onload="alert(1)"></svg>');
    expect(() =>
      validateUploadedFile(
        { buffer: xssBuf, originalname: 'fake.pdf', size: xssBuf.length },
        1024 * 1024,
      ),
    ).toThrow(BadRequestException);
  });

  it('rejects mismatched file extensions or declared dangerous MIME types', () => {
    const pdfBuf = Buffer.from('%PDF-1.7 spoofed ext');
    expect(() =>
      validateUploadedFile(
        { buffer: pdfBuf, originalname: 'payload.png', size: pdfBuf.length },
        1024 * 1024,
      ),
    ).toThrow(BadRequestException);

    expect(() =>
      validateUploadedFile(
        {
          buffer: pdfBuf,
          originalname: 'doc.pdf',
          mimetype: 'image/svg+xml',
          size: pdfBuf.length,
        },
        1024 * 1024,
      ),
    ).toThrow(BadRequestException);
  });

  it('rejects oversized uploads', () => {
    const pdfBuf = Buffer.from('%PDF-1.7 big');
    expect(() =>
      validateUploadedFile({ buffer: pdfBuf, originalname: 'big.pdf', size: 2048 }, 1024),
    ).toThrow(BadRequestException);
  });

  it('infers safe MIME types from storage keys', () => {
    expect(inferMimeTypeFromKey('finance/expenses/123/abc.pdf')).toBe('application/pdf');
    expect(inferMimeTypeFromKey('abc.jpg')).toBe('image/jpeg');
    expect(inferMimeTypeFromKey('unknown.bin')).toBe('application/octet-stream');
  });
});
