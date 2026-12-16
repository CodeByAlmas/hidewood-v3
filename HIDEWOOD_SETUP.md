# Hidewood - setup and go-live guide

One codebase serves two stores:

| | hidewood.in | hidewood.com |
|---|---|---|
| Prices | Rupees (INR), set per product | US dollars by default; the visitor may choose EUR, GBP, AED, AUD, CAD or SGD |
| Delivery | India only | The countries in `SHIP_COUNTRIES` (India is refused) |
| Payment | Razorpay (UPI, cards, netbanking) and Cash on Delivery | Razorpay International Payments (supported foreign currencies) |
| Shipping | Shiprocket domestic | Shiprocket international |

Which store a visitor sees is decided **only by the domain they opened** (`INDIA_HOSTS`). Nothing the browser sends
(prices, currency, country, headers in the request body) can move an order from one store to the other.

---

## 1. Install and database

```bash
npm install
# 1) take a backup/branch of your Neon database first
npx prisma db push        # creates the new tables and columns; existing rows are kept
npm run build             # runs prisma generate + next build
```

Things to check after the first deploy:
* Every product needs a **USD price** (Admin > Products > "International Price (USD)"). A product without one is simply not listed on hidewood.com.
* **HSN code and GST rate** per product (Admin > Products). The invoice uses them. Ask your CA for the right values (leather belts/wallets/footwear/jackets are often different).
* "Units in stock" per size is optional. Leave it empty if you do not want stock tracking for a piece.
* Put your images in `public/` exactly as the project expects (see "Files you must have" below).

## 2. Environment variables

Copy `.env.example` to `.env` (local) or add the same names in Vercel > Settings > Environment Variables.
`APP_SECRET`, `ADMIN_PASSWORD`, `ADMIN_SESSION_SECRET` and `CRON_SECRET` are mandatory. Open **Admin > System**: it shows a green or red line
for every setting, so you can see what is still missing.

## 3. Domains

Point **both** `hidewood.in` and `hidewood.com` (and the `www` names) to the same deployment. Set `INDIA_HOSTS`, `SITE_URL_IN`, `SITE_URL_GLOBAL`.
Use HTTPS only. Login cookies are marked Secure in production and will not work over plain HTTP.

## 4. Webhooks and the scheduler (all four are needed)

| Where | URL | Notes |
|---|---|---|
| Razorpay > Webhooks | `https://hidewood.in/api/webhook/razorpay` (or `.com`) | events `payment.captured`, `order.paid`, `payment.failed`, `refund.processed`, `refund.created`, `refund.failed`; copy the secret to `RAZORPAY_WEBHOOK_SECRET`. Ensure International Payments is enabled in Razorpay Dashboard for all supported `.com` currencies (`USD`, `EUR`, `GBP`, `AED`, `AUD`, `CAD`, `SGD`). |
| Stripe > Webhooks (optional legacy) | `https://hidewood.com/api/webhook/stripe` | only needed if historical Stripe orders/refunds remain open; new `.com` checkouts use Razorpay. |
| Shiprocket (tracking webhook, see Shiprocket Settings > API; ask their support if you cannot find it) | `https://hidewood.in/api/webhook/courier` | send the header `x-api-key` = `SHIPROCKET_WEBHOOK_TOKEN`. Gives live tracking, delivered / RTO updates. If it is missing, the scheduler still checks tracking, just more slowly. |
| Scheduler | `GET https://hidewood.in/api/cron/maintenance` with header `Authorization: Bearer <CRON_SECRET>` | every 5-10 minutes. `vercel.json` sets a daily Hobby-compatible fallback (`0 3 * * *`), and `.github/workflows/maintenance-cron.yml` triggers the endpoint every 10 minutes (`*/10 * * * *`) once `CRON_SECRET` and `HIDEWOOD_CRON_URL` are configured. **On Vercel's Hobby plan, cron jobs inside `vercel.json` may run only once a day (and more frequent schedules fail deployment; Hobby is also for personal, non-commercial projects).** A real store should use Vercel Pro (or keep the external workflow / `cron-job.org` pinger). |

What the scheduler does: cancels unpaid orders after the 36-minute stock hold (and gives the stock and coupon back), recovers payments whose webhook was lost,
sends and retries e-mails, checks courier tracking when a webhook was missed, refreshes exchange rates, deletes expired login codes and sessions.
If it stops running, Admin > System shows the time it last ran.

## 5. E-mail and SMS (customers cannot log in or place COD orders without them)

* **E-mail (Resend):** verify your domain (add the SPF and DKIM records Resend shows you), then set `RESEND_API_KEY` and `EMAIL_FROM`. Login codes, order confirmations, shipping, refund and return e-mails all use it.
* **SMS (MSG91 or Twilio):** needed for the 6-digit code that confirms a phone number before a Cash on Delivery order. In India the OTP message template must be registered and approved under **TRAI DLT** before it can be sent. Set `SMS_PROVIDER`, the keys and `MSG91_OTP_TEMPLATE_ID`.
* In production a missing provider is treated as an **error** (the code is never printed to a log), so check Admin > System.

## 6. Legal and business details (the site shows these to customers)

Fill `SELLER_*`, `SUPPORT_*` and `GRIEVANCE_OFFICER_*`. They appear on invoices, in the footer and on the Returns, Shipping, Privacy, Terms and Grievance pages.
**Have a lawyer read those five pages before launch.** They are written to match what the software really does (7-day returns, refund timing, COD rules, duties on international parcels), but they are not legal advice.
Change the numbers in `.env` if your policy differs (`RETURN_WINDOW_DAYS`, shipping fees, free-shipping limits, COD limits); the pages follow automatically.

## 7. What a customer can do

Browse and filter, pick a size (sold-out sizes are disabled, "only 2 left" is shown), add to bag, log in with an e-mail code (no password), save addresses, pay online
(Razorpay) or Cash on Delivery (phone confirmed by SMS code), apply a coupon, see a GST invoice, track the parcel, cancel before packing, request a return after delivery,
and get an e-mail at each step. The same payment can never be taken twice and an order can never be placed for a price or quantity the server did not calculate itself.

## 8. What you can do in the private admin console (`<ADMIN_ROUTE_PATH>`)

> Note: Public `/admin` and direct `/hw-internal-panel` routes are permanently disabled (`HTTP 404`). Set the server-only `ADMIN_ROUTE_PATH` environment variable and open `https://hidewood.in/<ADMIN_ROUTE_PATH>`.

Orders (pack, ship through Shiprocket, print label/invoice, cancel, refund, notes), Returns (approve / reject / refund), Coupons, Inventory (stock per size), Customers (including COD blocking), Inbox (contact messages, corporate enquiries, early-access sign-ups), System (health check).

## 9. Test in TEST mode before going live

| Test | Expected |
|---|---|
| Sign up with e-mail code on .in | code arrives, you land back in your bag |
| Razorpay test UPI / card success (.in) | order PAID once, stock reduced once, confirmation e-mail |
| Razorpay: close the popup and click Pay again | same order, no second order |
| Razorpay: failed card, retry | same order, one payment |
| Razorpay international test card (.com USD/EUR/etc.) | order PAID in chosen currency once, stock reduced once, confirmation e-mail |
| Razorpay international card declined / modal closed | order remains PENDING until 36m hold expires or retried cleanly |
| Stop the server during payment, start it again | the gateway retries the webhook, order becomes PAID |
| Double-click "Place order" | one order |
| DevTools: change quantity, price or currency in the request | rejected or ignored |
| COD on .in: wrong code, right code | wrong code refused, right code allows the order |
| COD order, then "Ship via Shiprocket" in admin | AWB and label created, customer e-mailed |
| .com with an Indian address | refused |
| Customer cancels a paid order before packing | refund started, e-mail sent |
| Mark an order delivered, customer requests a return | appears in Admin > Returns |

## 10. Files you must have in `public/` (the zip you sent did not contain this folder)

`belt-macro.png`, `AtelierFresh.png`, `BodyAcclimation.png`, `HeirloomValut.png`, `video-kinetic.mp4`,
`banners/banner-{accessories,denim,footwear,formal,jackets,travel,wallets}.png`, `combos/{executive-ensemble,gentlemans-set,riders-duo,weekend-explorer}.png`.
A missing image is hidden gracefully (it no longer loops), but the page will look empty in that spot.

## 11. Known limits and decisions that are yours

* **Wording to confirm:** "Craftsmanship Warranty" (Returns page, section 6), the "Final Sale / personalised items cannot be returned" rule, and the marketing claims in banners (genuine leather, brass hardware, ...). Remove or change anything you cannot stand behind.
* Product reviews: the old made-up reviews were removed. Verified-buyer reviews are not built yet.
* Rate limiting is stored in the database, so it works on several servers; for very high traffic add a CDN / WAF (Cloudflare) in front.
* Banners and some images are India-themed on hidewood.com too; replace them if you want a separate global look.
* The structured-data (SEO) block on the home page still names `hidewood.in`.
* GST treatment (HSN, rate, export under LUT) is implemented as configured above; confirm it with your CA before the first real invoice.
