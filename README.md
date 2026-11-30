# Hidewood store

One Next.js codebase, two stores: **hidewood.in** (India, rupees, Razorpay + Cash on Delivery) and **hidewood.com** (worldwide, dollars or the customer's currency, Stripe). Shipping through Shiprocket.

* **Setup, webhooks, go-live steps and what to test:** [HIDEWOOD_SETUP.md](./HIDEWOOD_SETUP.md)
* **All settings:** [.env.example](./.env.example) (Admin > System shows what is still missing)
* **Real-life scenarios that were checked automatically:** [TEST_SCENARIOS.md](./TEST_SCENARIOS.md)

```bash
npm install
npx prisma db push
npm run dev      # http://localhost:3000  (localhost is the India store unless DEV_REGION=GLOBAL)
```

Note for developers: this is Next.js 16 (`proxy.ts` instead of `middleware.ts`, async `params`). See `AGENTS.md`.
