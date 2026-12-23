import { loadAndVerifyTestEnv } from './testDbGuard';

// Must be imported BEFORE `@/lib/prisma` in every test file so `.env.test` is loaded
// and validated before Prisma's runtime dotenv loader can populate production `.env`.
loadAndVerifyTestEnv();
