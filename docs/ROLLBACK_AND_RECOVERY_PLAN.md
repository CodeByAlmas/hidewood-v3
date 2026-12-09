# Hidewood v3 — Rollback & Incident Recovery Plan

**Last Verified:** 2026-12-05

---

## 1. Deployment Rollback (Vercel)
If a new production deployment introduces an error:
1. Open **Vercel Dashboard -> Hidewood v3 -> Deployments**.
2. Locate the last known healthy **Production** deployment.
3. Click **`...` -> Promote to Production** (instant atomic CDN/Edge pointer rollback).
4. **Source Rollback (Git):** If reverting commits cleanly in repository:
   ```bash
   git log --oneline -n 10
   git revert <bad-commit-sha>
   git push origin main
   ```
   Never force-push (`git push --force`) over production history or alter Prisma schema destructively during rollback.

---

## 2. Database Backup & Recovery (Neon PostgreSQL)
- **Before any schema or bulk data change:** Create a **Neon Branch / Instant Restore Point** in Neon Console (`hidewood` production project).
- **Schema safety rule:** Never run `npx prisma db push --force-reset` or test seed scripts against production `DATABASE_URL`.
- **Order / Stock Recovery:** All order state transitions and stock adjustments are recorded in `OrderEvent` and `AuditLog`.
- **Expired Unpaid Orders Stuck:** If stock remains held past checkout expiry:
  - Trigger `/api/cron/maintenance` manually with `Authorization: Bearer <CRON_SECRET>` to run `expireStaleOrders` (reconciles captured payments before releasing unpaid stock).

---

## 3. Incident Playbooks

### A. Admin Passkey or Concealed Path Compromised
1. In Vercel Production Env Vars, immediately change:
   - `ADMIN_PASSWORD` (invalidates future logins)
   - `ADMIN_SESSION_SECRET` (**immediately invalidates all active `hw_admin` sessions across all browsers!**)
   - `ADMIN_ROUTE_PATH` (moves private admin panel to a new secret path)
2. Redeploy Vercel Production so env changes take effect immediately.
3. Inspect `<NEW_CONCEALED_PATH>/system` -> Recent `AuditLog` entries for unauthorized IP addresses or unexpected mutations.

### B. Payment Webhook Disruption (Razorpay / Stripe)
- **Built-in Safeguard:** `/api/webhook/razorpay` and `/api/webhook/stripe` return `HTTP 500` on DB error so gateways automatically retry. `/api/cron/maintenance` also reconciles unsettled `PENDING` orders directly against Razorpay/Stripe APIs before ever cancelling.
- **Recovery:** Re-verify `RAZORPAY_WEBHOOK_SECRET` / `STRIPE_WEBHOOK_SECRET` in Vercel -> trigger `/api/cron/maintenance` -> check `<Private Admin>/orders?status=PAYMENT_REVIEW` for any flagged mismatch orders.

### C. Shiprocket Failure / Stuck Tracking
- If Shiprocket auth fails (`422` / `401`) or courier API is degraded:
  - Customers can still check out (pincode lookup fails open cleanly).
  - Dispatchers can book shipments directly in Shiprocket Dashboard and record courier + AWB via **Manual Ship** inside `<Private Admin>/orders/[id]` (which still issues the GST/Export invoice automatically).

### D. Email / Notification Outbox Backlog
- Check `<Private Admin>/system` for `failed` / `dead` items in `Notification`.
- Fix `RESEND_API_KEY` or `EMAIL_FROM` in Vercel, redeploy, and invoke `/api/cron/maintenance` (`Authorization: Bearer <CRON_SECRET>`) to flush queued retries.
