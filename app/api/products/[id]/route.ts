import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { verifyAdminToken } from '@/lib/adminAuth';
import { normalizeSizes, productUpdateSchema } from '@/lib/productSchema';
import { audit } from '@/lib/audit';

export const dynamic = 'force-dynamic';

export async function PUT(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    if (!verifyAdminToken(req)) {
      return NextResponse.json({ error: 'Unauthorized Atelier Admin Access' }, { status: 401 });
    }

    const { id } = await params;
    const checked = productUpdateSchema.safeParse(await req.json().catch(() => null));
    if (!checked.success) {
      return NextResponse.json({ error: checked.error.issues[0]?.message || 'Invalid product data' }, { status: 400 });
    }
    const body = checked.data;

    const updatedProduct = await prisma.product.update({
      where: { id },
      data: {
        ...(body.name && { name: body.name }),
        ...(body.category && { category: body.category }),
        ...(body.subCategory !== undefined && { subCategory: body.subCategory }),
        ...(body.mrp !== undefined && { mrp: Number(body.mrp) }),
        ...(body.price !== undefined && { price: Number(body.price) }),
        ...(body.priceUsd !== undefined && { priceUsd: body.priceUsd }),
        ...(body.inStock !== undefined && { inStock: Boolean(body.inStock) }),
        ...(body.featuredSale !== undefined && { featuredSale: Boolean(body.featuredSale) }),
        ...(body.isNewArrival !== undefined && { isNewArrival: Boolean(body.isNewArrival) }),
        ...(body.coverPrimary !== undefined && { coverPrimary: body.coverPrimary }),
        ...(body.coverHover !== undefined && { coverHover: body.coverHover }),
        ...(body.images && { images: body.images }),
        ...(body.sizes && normalizeSizes(body.sizes)?.length ? { sizes: normalizeSizes(body.sizes) } : {}),
        ...(body.hasColors !== undefined && { hasColors: Boolean(body.hasColors) }),
        ...(body.colors !== undefined && { colors: body.colors }),
        ...(body.description !== undefined && { description: body.description }),
        ...(body.spec !== undefined && { spec: body.spec }),
        ...(body.hsnCode && { hsnCode: body.hsnCode }),
        ...(body.gstRate !== undefined && { gstRate: body.gstRate }),
        ...(body.weightGrams !== undefined && { weightGrams: body.weightGrams }),
        ...(body.returnable !== undefined && { returnable: Boolean(body.returnable) }),
      },
    });
    await audit('admin', 'product.update', 'Product', id, { fields: Object.keys(body) });

    return NextResponse.json({ product: updatedProduct }, { status: 200 });
  } catch (error: any) {
    if (error?.code === 'P2025') return NextResponse.json({ error: 'Product not found' }, { status: 404 });
    console.error('Update product error:', error);
    return NextResponse.json(
      { error: 'Failed to update product' },
      { status: 500 }
    );
  }
}

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    if (!verifyAdminToken(req)) {
      return NextResponse.json({ error: 'Unauthorized Atelier Admin Access' }, { status: 401 });
    }

    const { id } = await params;

    await prisma.product.delete({
      where: { id },
    });
    await audit('admin', 'product.delete', 'Product', id);

    return NextResponse.json(
      { message: 'Product deleted permanently from database.' },
      { status: 200 }
    );
  } catch (error: any) {
    if (error?.code === 'P2025') return NextResponse.json({ error: 'Product not found' }, { status: 404 });
    console.error('Delete product error:', error);
    return NextResponse.json(
      { error: 'Failed to delete product' },
      { status: 500 }
    );
  }
}