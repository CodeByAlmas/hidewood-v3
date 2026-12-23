import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { verifyAdminSession } from '@/lib/adminAuth';
import { adminGate, ipOf } from '@/lib/adminApi';
import crypto from 'crypto';
import { normalizeSizes, productInputSchema, stockRowsFor } from '@/lib/productSchema';
import { loadAvailability } from '@/lib/stock';
import { audit } from '@/lib/audit';

export const dynamic = 'force-dynamic';

// 1. GET: public catalogue. `availability` tells the storefront which sizes can still be bought (capped at 10 so
//    exact stock levels are not exposed).
export async function GET(req?: NextRequest) {
  try {
    const isAdmin = req ? await verifyAdminSession(req) : false;
    const products = await prisma.product.findMany({
      orderBy: { createdAt: 'desc' },
    });
    const av = await loadAvailability(prisma, products);
    const cap = (n: number | null) => (n === null ? null : Math.max(0, Math.min(n, 10)));
    const shaped = products.map((p) => {
      const a = av.get(p.id)!;
      // exact units are a business secret (competitors / scrapers): only the admin panel gets stockCount
      const { stockCount, ...publicFields } = p;
      return {
        ...publicFields,
        ...(isAdmin ? { stockCount } : {}),
        availability: {
          perSize: a.perSize,
          sizes: Object.fromEntries(p.sizes.map((sz) => [sz, cap(a.forSize(sz))])),
        },
      };
    });
    return NextResponse.json({ products: shaped }, { status: 200 });
  } catch (error: unknown) {
    console.error('Fetch products error:', error instanceof Error ? error.message : 'fetch error');
    return NextResponse.json(
      { error: 'Failed to fetch catalog' },
      { status: 500 }
    );
  }
}

// 2. POST: Create a new product in Neon DB (Strictly Admin Authorized)
export async function POST(req: NextRequest) {
  try {
    const g = await adminGate(req);
    if (g) return g;

    const rawBody = await req.json().catch(() => null);
    const checked = productInputSchema.safeParse(rawBody);
    if (!checked.success) {
      return NextResponse.json({ error: checked.error.issues[0]?.message || 'Invalid product data' }, { status: 400 });
    }
    const body = checked.data;

    const {
      name,
      category,
      subCategory,
      mrp,
      price,
      priceUsd,
      stockCount,
      isNewArrival,
      coverPrimary,
      coverHover,
      images,
      sizes,
      hasColors,
      colors,
      description,
      spec,
      hsnCode,
      gstRate,
      weightGrams,
      returnable,
      stockBySize,
    } = body;

    if (!name || !category || !price) {
      return NextResponse.json(
        { error: 'Name, category and price are required fields.' },
        { status: 400 }
      );
    }

    const sizeList = normalizeSizes(sizes);
    const finalSizes = sizeList && sizeList.length > 0 ? sizeList : ['Free Size'];
    const stockPlan = stockRowsFor(finalSizes, stockBySize);
    if ('error' in stockPlan) return NextResponse.json({ error: stockPlan.error }, { status: 400 });
    const perSize = stockPlan.rows.length > 0;
    const inStock = perSize ? stockPlan.rows.some((r) => r.quantity > 0) : stockCount === null || stockCount === undefined ? true : stockCount > 0;

    // readable, unique web address: "classic-belt", then "classic-belt-a1b2c3" if that name is taken
    const baseSlug =
      name
        .toLowerCase()
        .trim()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/(^-|-$)+/g, '')
        .slice(0, 80) || 'product';
    let uniqueSlug = baseSlug;
    for (let i = 0; i < 5 && (await prisma.product.findUnique({ where: { slug: uniqueSlug }, select: { id: true } })); i++) {
      uniqueSlug = `${baseSlug}-${crypto.randomBytes(3).toString('hex')}`;
    }

    const newProduct = await prisma.product.create({
      data: {
        slug: uniqueSlug,
        name,
        category,
        subCategory: subCategory || 'General',
        mrp: mrp ? Number(mrp) : Number(price),
        price: Number(price),
        priceUsd: priceUsd ?? null,
        stockCount: perSize ? null : stockCount ?? null,
        inStock,
        featuredSale: false,
        isNewArrival: isNewArrival !== undefined ? Boolean(isNewArrival) : true,
        coverPrimary: coverPrimary || null,
        coverHover: coverHover || null,
        images: images && images.length > 0 ? images : ['/belt-macro.png'],
        sizes: finalSizes,
        hasColors: Boolean(hasColors),
        colors: hasColors && colors ? colors : [],
        description: description || '',
        spec: spec || '',
        ...(hsnCode ? { hsnCode } : {}),
        ...(gstRate !== undefined ? { gstRate } : {}),
        ...(weightGrams !== undefined ? { weightGrams } : {}),
        ...(returnable !== undefined ? { returnable } : {}),
        ...(perSize ? { stock: { create: stockPlan.rows } } : {}),
      },
    });
    await audit('admin', 'product.create', 'Product', newProduct.id, { name: newProduct.name }, ipOf(req));

    return NextResponse.json({ product: newProduct }, { status: 201 });
  } catch (error: unknown) {
    console.error('Create product error:', error instanceof Error ? error.message : 'create error');
    return NextResponse.json(
      { error: 'Failed to create product' },
      { status: 500 }
    );
  }
}