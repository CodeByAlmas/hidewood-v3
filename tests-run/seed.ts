import { loadAndVerifyTestEnv, verifyConnectedTestDb } from './testDbGuard';

async function main() {
  // Verify flag, `.env.test`, and endpoint identity strictly BEFORE importing Prisma (`@/lib/prisma`).
  const identity = loadAndVerifyTestEnv(process.cwd(), { requireConfirmFlag: true, argv: process.argv });
  const { prisma } = await import('@/lib/prisma');
  await verifyConnectedTestDb(prisma);

  await prisma.product.deleteMany({ where: { slug: { in: ['e2e-belt', 'e2e-wallet'] } } });
  const belt = await prisma.product.create({
    data: {
      slug: 'e2e-belt',
      name: 'E2E Bridle Belt',
      category: 'Belts',
      price: 2499,
      mrp: 3499,
      priceUsd: 49,
      sizes: ['32', '34', '36'],
      description: 'Full-grain bridle leather belt.',
      spec: 'Full grain',
      images: ['/belt-macro.png'],
      inStock: true,
      hsnCode: '4203',
      gstRate: 18,
      returnable: true,
      weightGrams: 350,
      stock: { create: [{ size: '32', quantity: 5 }, { size: '34', quantity: 0 }, { size: '36', quantity: 2 }] },
    },
  });
  const wallet = await prisma.product.create({
    data: {
      slug: 'e2e-wallet',
      name: 'E2E Folio Wallet',
      category: 'Wallets',
      price: 1499,
      mrp: 1999,
      priceUsd: 29,
      sizes: ['Free Size'],
      description: 'Bi-fold wallet.',
      spec: 'Full grain',
      images: ['/belt-macro.png'],
      inStock: true,
      stockCount: 20,
      hsnCode: '4202',
      gstRate: 18,
      returnable: false,
      weightGrams: 120,
    },
  });
  console.log(`seeded (${identity.epHash}/${identity.database}):`, belt.slug, wallet.slug);
  await prisma.$disconnect();
}

main().catch((err) => {
  console.error(err?.message || err);
  process.exit(1);
});
