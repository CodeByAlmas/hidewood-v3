import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { adminGate, ipOf } from '@/lib/adminApi';
import { normalizeSizes, productUpdateSchema } from '@/lib/productSchema';
import { audit } from '@/lib/audit';

export const dynamic = 'force-dynamic';

export async function PUT(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const g = await adminGate(req);
    if (g) return g;

    const { id } = await params;
    const checked = productUpdateSchema.safeParse(await req.json().catch(() => null));
    if (!checked.success) {
      return NextResponse.json({ error: checked.error.issues[0]?.message || 'Invalid product data' }, { status: 400 });
    }
    const body = checked.data;

    const nextSizes = body.sizes ? normalizeSizes(body.sizes) : undefined;
    const updatedProduct = await prisma.$transaction(async (tx) => {
      const product = await tx.product.update({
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
          ...(nextSizes?.length ? { sizes: nextSizes } : {}),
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
      if (nextSizes?.length) {
        const existingStock = await tx.productStock.findMany({ where: { productId: id }, select: { size: true } });
        if (existingStock.length > 0) {
          const known = new Set(existingStock.map((s) => s.size.toLowerCase()));
          const missing = nextSizes.filter((s) => !known.has(s.toLowerCase()));
          if (missing.length > 0) {
            await tx.productStock.createMany({
              data: missing.map((size) => ({ productId: id, size, quantity: 0 })),
              skipDuplicates: true,
            });
          }
        }
      }
      return product;
    });
    await audit('admin', 'product.update', 'Product', id, { fields: Object.keys(body) }, ipOf(req));

    return NextResponse.json({ product: updatedProduct }, { status: 200 });
  } catch (error: unknown) {
    if ((error as { code?: string })?.code === 'P2025') return NextResponse.json({ error: 'Product not found' }, { status: 404 });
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
    const g = await adminGate(req);
    if (g) return g;

    const { id } = await params;

    await prisma.product.delete({
      where: { id },
    });
    await audit('admin', 'product.delete', 'Product', id, undefined, ipOf(req));

    return NextResponse.json(
      { message: 'Product deleted permanently from database.' },
      { status: 200 }
    );
  } catch (error: unknown) {
    if ((error as { code?: string })?.code === 'P2025') return NextResponse.json({ error: 'Product not found' }, { status: 404 });
    console.error('Delete product error:', error);
    return NextResponse.json(
      { error: 'Failed to delete product' },
      { status: 500 }
    );
  }
}