import { NextRequest, NextResponse } from 'next/server';
import { v2 as cloudinary } from 'cloudinary';
import { adminGate, ipOf } from '@/lib/adminApi';
import { audit } from '@/lib/audit';

cloudinary.config({
  cloud_name: process.env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME,
  api_key: process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET,
});

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  try {
    const g = await adminGate(req);
    if (g) return g;

    const { image } = await req.json();

    if (!image || typeof image !== 'string') {
      return NextResponse.json({ error: 'No valid image provided' }, { status: 400 });
    }

    // Security check: restrict to standard base64 image payload & approx 8MB limit
    const match = /^data:image\/(png|jpe?g|webp|gif);base64,/.exec(image);
    if (!match || image.length > 10 * 1024 * 1024) {
      return NextResponse.json({ error: 'Invalid image format or file size exceeds 8MB limit.' }, { status: 400 });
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
    console.error('Cloudinary upload error:', error);
    return NextResponse.json(
      { error: 'Image upload failed' },
      { status: 500 }
    );
  }
}