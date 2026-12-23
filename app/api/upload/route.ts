import { NextRequest, NextResponse } from 'next/server';
import { v2 as cloudinary } from 'cloudinary';
import { z } from 'zod';
import { adminGate, ipOf } from '@/lib/adminApi';
import { audit } from '@/lib/audit';

cloudinary.config({
  cloud_name: process.env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME,
  api_key: process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET,
});

export const dynamic = 'force-dynamic';

const uploadSchema = z.object({
  image: z.string().min(1, 'No valid image provided'),
});

function hasValidImageMagic(kind: string, buf: Buffer): boolean {
  if (buf.length < 12) return false;
  if (kind === 'png') {
    return buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47 && buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a;
  }
  if (kind === 'jpeg' || kind === 'jpg') {
    return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  }
  if (kind === 'gif') {
    return buf.subarray(0, 4).toString('ascii') === 'GIF8';
  }
  if (kind === 'webp') {
    return buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP';
  }
  return false;
}

function cloudinaryEnvReady(): boolean {
  return Boolean(
    process.env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME?.trim() &&
    process.env.CLOUDINARY_API_KEY?.trim() &&
    process.env.CLOUDINARY_API_SECRET?.trim()
  );
}

export async function POST(req: NextRequest) {
  try {
    const g = await adminGate(req);
    if (g) return g;

    if (process.env.NODE_ENV === 'production' && !cloudinaryEnvReady()) {
      return NextResponse.json({ error: 'Image upload service is not configured.' }, { status: 503 });
    }

    const raw = await req.json().catch(() => null);
    const parsed = uploadSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message || 'Invalid upload payload.' }, { status: 400 });
    }
    const { image } = parsed.data;

    // Security check: restrict to standard base64 image payload, verify decoded magic bytes, & approx 8MB limit
    const match = /^data:image\/(png|jpe?g|webp|gif);base64,([A-Za-z0-9+/=]+)$/.exec(image);
    if (!match || image.length > 10 * 1024 * 1024) {
      return NextResponse.json({ error: 'Invalid image format or file size exceeds 8MB limit.' }, { status: 400 });
    }
    const decoded = Buffer.from(match[2], 'base64');
    if (!hasValidImageMagic(match[1], decoded)) {
      return NextResponse.json({ error: 'Uploaded file contents do not match declared image format.' }, { status: 400 });
    }

    if (cloudinaryEnvReady()) {
      cloudinary.config({
        cloud_name: process.env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME,
        api_key: process.env.CLOUDINARY_API_KEY,
        api_secret: process.env.CLOUDINARY_API_SECRET,
      });
    }

    const uploadResponse = await cloudinary.uploader.upload(image, {
      folder: 'hidewood-catalog',
      resource_type: 'image',
    });

    await audit(
      'admin',
      'media.upload',
      'Media',
      typeof uploadResponse.public_id === 'string' ? uploadResponse.public_id : undefined,
      {
        folder: 'hidewood-catalog',
        format: typeof uploadResponse.format === 'string' ? uploadResponse.format : match[1],
        bytes: typeof uploadResponse.bytes === 'number' ? uploadResponse.bytes : null,
      },
      ipOf(req)
    );

    return NextResponse.json({ url: uploadResponse.secure_url }, { status: 200 });
  } catch (error: unknown) {
    console.error('Cloudinary upload error:', error instanceof Error ? error.message : 'Unknown error');
    return NextResponse.json(
      { error: 'Image upload failed' },
      { status: 500 }
    );
  }
}