import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { adminGate, ipOf } from '@/lib/adminApi';
import { audit } from '@/lib/audit';
import {
  ALLOWED_UPLOAD_FOLDER,
  MAX_RAW_BODY_BYTES,
  inspectCloudinaryConfig,
  sanitizeCloudinaryError,
  uploadImageToCloudinary,
  validateBase64ImagePayload,
  validateCloudinaryUploadResult,
} from '@/lib/cloudinary';

export const dynamic = 'force-dynamic';

const uploadSchema = z
  .object({
    image: z.string().min(1, 'No valid image provided'),
  })
  .strict();

export async function POST(req: NextRequest) {
  let creds: { cloudName: string; apiKey: string; apiSecret: string } | undefined;
  try {
    const g = await adminGate(req);
    if (g) return g;

    const cfg = inspectCloudinaryConfig();
    if (!cfg.ok) {
      return NextResponse.json({ error: cfg.error }, { status: 503 });
    }
    if (cfg.configured) creds = cfg.creds;

    const contentLengthHeader = req.headers.get('content-length');
    if (contentLengthHeader) {
      const contentLength = Number(contentLengthHeader);
      if (Number.isFinite(contentLength) && contentLength > MAX_RAW_BODY_BYTES) {
        return NextResponse.json(
          { error: 'Image exceeds the 3 MB server upload limit. Please compress or resize the photo before uploading.' },
          { status: 413 }
        );
      }
    }

    const rawText = await req.text().catch(() => '');
    if (Buffer.byteLength(rawText, 'utf8') > MAX_RAW_BODY_BYTES) {
      return NextResponse.json(
        { error: 'Image exceeds the 3 MB server upload limit. Please compress or resize the photo before uploading.' },
        { status: 413 }
      );
    }

    let rawJson: unknown = null;
    try {
      rawJson = rawText ? JSON.parse(rawText) : null;
    } catch {
      return NextResponse.json({ error: 'Invalid JSON upload payload.' }, { status: 400 });
    }

    const parsed = uploadSchema.safeParse(rawJson);
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message || 'Invalid upload payload.' }, { status: 400 });
    }

    const imgCheck = validateBase64ImagePayload(parsed.data.image);
    if (!imgCheck.ok) {
      return NextResponse.json({ error: imgCheck.error }, { status: imgCheck.status });
    }

    const uploadResponse = await uploadImageToCloudinary(parsed.data.image, creds);
    const verified = validateCloudinaryUploadResult(uploadResponse);
    if (!verified.ok) {
      return NextResponse.json({ error: verified.error }, { status: 502 });
    }

    await audit(
      'admin',
      'media.upload',
      'Media',
      verified.publicId ?? undefined,
      {
        folder: ALLOWED_UPLOAD_FOLDER,
        format: verified.format ?? imgCheck.format,
        bytes: verified.bytes ?? imgCheck.bytes,
        width: imgCheck.width,
        height: imgCheck.height,
      },
      ipOf(req)
    );

    return NextResponse.json({ url: verified.secureUrl }, { status: 200 });
  } catch (error: unknown) {
    const isTimeout = error instanceof Error && error.name === 'UploadTimeoutError';
    console.error('Cloudinary upload error:', sanitizeCloudinaryError(error, creds));
    return NextResponse.json(
      { error: isTimeout ? 'Image upload timed out. Please retry.' : 'Image upload failed' },
      { status: isTimeout ? 504 : 502 }
    );
  }
}
