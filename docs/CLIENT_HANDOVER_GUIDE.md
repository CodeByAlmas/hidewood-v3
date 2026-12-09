# Hidewood v3 — Client Operational Handover Guide

**Prepared:** 2026-12-05  
**Platform:** Hidewood Dual-Store E-Commerce (`hidewood.in` India Store + `hidewood.com` Global Store)

---

## 1. Dual-Store Architecture Overview
Hidewood operates **both** storefronts from one deployment and database:
- **India Store (`hidewood.in`):** INR pricing (`Product.price`), Razorpay online payments, verified-phone Cash on Delivery (COD up to configured limit), domestic GST-inclusive tax invoices (`INV/YY-YY/XXXXXX`), and Shiprocket courier booking.
- **Global Store (`hidewood.com`):** USD base pricing (`Product.priceUsd`) with automatic FX display/checkout conversion (`AUD`, `CAD`, `EUR`, `GBP`, `SGD`, `AED`), Stripe Checkout, export zero-rated invoices under LUT (`EXP/YY-YY/XXXXXX`), and manual international fulfillment.
- Products **without** `priceUsd` set are automatically hidden/blocked on `hidewood.com` so India INR prices cannot leak internationally.

---

## 2. Accessing the Private Admin Console
- The old public `/admin` URL has been permanently disabled (`404 Not Found`).
- Access the atelier console exclusively using your **Private Admin URL** (`https://hidewood.in/<ADMIN_ROUTE_PATH>` — delivered separately in the owner-only credential note).
- **Security rules:**
  - Do not bookmark or share the private URL on public documents or screenshots.
  - Lockout kicks in automatically after 5 wrong passkey attempts within 15 minutes.
  - Sessions last 8 hours via HttpOnly strict cookies; click **Sign out** when finished on shared devices.

---

## 3. Daily Operations Guide

### Catalogue & Products (`<Private Admin>` -> Catalogue)
- **Create / Edit Product:** Always set **HSN Code** (`4202` for wallets/bags/accessories, `4203` for belts/apparel), **GST Rate** (typically `18%` for leather goods — confirm with CA), **Weight (grams)** (`> 0` for shipping), and **Cover Primary** Cloudinary image.
- **Global Store Visibility:** Fill **USD Price** (`priceUsd`) to sell on `hidewood.com`; clear the USD Price field back to blank and save to remove an item from the `.com` storefront.
- **Stock Modes:** Set per-size stock (`30, 32, 34, 36, 38`) or a single pool count on creation. After creation, **never** adjust stock from the edit modal — use the **Inventory** tab so concurrent customer checkouts are never overwritten.

### Inventory Management (`<Private Admin>/inventory`)
- Use the search bar or toggle **Low or sold out only (3 or fewer)**.
- Choose **Add / remove** (`+5`, `-2`) for incoming atelier batches or **Set exact count** after physical stock counts.

### Orders & Fulfillment (`<Private Admin>/orders`)
1. Review newly placed `PAID` / `COD_PLACED` orders and open an order detail view.
2. **India Dispatch:** Click **Ship via Shiprocket** (books order, requests AWB, and issues GST `TAX_INVOICE`) OR **Manual Ship** (enter courier & AWB manually).
3. **Global Dispatch:** Use **Manual Ship** (DHL/FedEx/India Post tracking) which generates the `EXPORT_INVOICE`.
4. **`PAYMENT_REVIEW` Status:** Appears if Razorpay/Stripe notified an amount/currency mismatch or late capture. Inspect the gateway dashboard first, then click **Accept Payment** (if valid) or **Refund / Cancel**.
5. **Invoices:** View or print GST Tax Invoices, Export Invoices, and Credit Notes directly from any order or customer account page.

### Returns, Refunds & Coupons
- **Returns (`<Private Admin>/returns`):** Review customer return requests -> Approve or Reject -> Mark Received (optionally restoring stock) -> Issue Refund (triggers gateway refund for online payments or marks manual UPI/bank refund queue for COD).
- **Coupons (`<Private Admin>/coupons`):** Create `%` or fixed (`₹`/`$`) promo codes with usage caps, per-customer caps, expiry dates, and `.in`/`.com` region scoping. Coupons already redeemed on an order are locked from deletion or code renaming.

### Customer Inquiries & Drops (`<Private Admin>/inbox`)
- View contact messages, bespoke/corporate gifting inquiries, and early-access drop reservation emails/passkeys.

### System Health (`<Private Admin>/system`)
- Check before major campaigns or drops: verifies Neon DB health, configured env keys (21 readiness checks), email outbox queue (retry/dead counts), last background cron run timestamp, live exchange rates, and recent admin security audit logs.

---

## 4. Before Opening Store to Real Customers (Owner Checklist)
1. Confirm live **Resend**, **MSG91/Twilio**, **Stripe**, **Razorpay Live**, and valid **Shiprocket** API credentials in Vercel Production env vars.
2. Fill **Grievance Officer Name**, **Support Phone**, and **LUT ARN** for legal compliance pages (`/privacy`, `/terms`, `/returns`, `/shipping-policy`, `/grievance`).
3. Populate real leather catalogue SKUs, sizes, stock counts, and photography in the production Neon DB (currently empty at launch).
4. Replace or update static showcase items (`components/ComboSection.tsx`, `components/TiltedTilesReviews.tsx`) with verified brand combos & genuine customer reviews, or switch them off before public launch.
5. Verify Vercel Cron plan compatibility (Pro `*/10 * * * *` or Hobby + external authenticated pinger).
