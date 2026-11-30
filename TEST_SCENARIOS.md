# Real-life scenarios checked automatically

Each line below is one automated check that ran against a real database with the real route code (payment gateways and couriers were simulated). All passed at delivery time.
**172 automated checks pass.** (A few run several times with different inputs, so the list below has fewer lines.)


## Core: pricing, stock, checkout, payments, webhooks


**Pricing and region lock**

- India store prices come from the server in INR; client-sent price / currency / region are ignored
- Free shipping applies at the India threshold
- .com store: USD by default with its own USD prices, Stripe session carries exact totals + compliance data
- .com customer can choose a currency; unknown / INR currency falls back to USD
- Cannot use the .in store to ship abroad
- Cannot use the .com store for an address in India
- Product without a USD price cannot be bought on .com; INR-only price cannot leak
- Cash on Delivery is refused on the .com store
- Unknown host defaults to the global store (never to India pricing)

**Quantity / input tampering**

- rejects invalid quantities (zero, negative, fractions, text, too many)
- splitting one product over several lines cannot dodge the per-item limit
- unknown product / size / sold-out flag / more than stock are all refused without touching stock
- login is required to check out
- missing / malformed idempotency key is refused

**Checkout: retries, gateway failures**

- same Idempotency-Key twice => one order, one Razorpay order, one stock hold
- 10 parallel identical requests (double-click storm) => exactly one order
- one customer cannot reuse another customer's checkout key
- Razorpay down at checkout => no order is left behind, stock is returned, customer is told to retry
- Stripe down at checkout => same clean failure

**Overselling**

- last unit: 8 customers race for 1 item => exactly one order, stock 0, nobody oversold
- pool stock (single number): 12 buyers x 1 unit for 5 units => exactly 5 orders
- stock is per size: selling out M does not block S
- size lookup is case-insensitive but stock rows keep the canonical size

**Payment success, failure, duplicates**

- Razorpay webhook marks the order PAID once; replaying the same event and a second event for the same payment change nothing
- webhook with a bad signature is rejected and changes nothing
- 20 simultaneous payment confirmations (webhook + browser + cron) => one PAID, nothing refunded
- customer pays TWICE with two different payments => second payment is refunded automatically
- amount mismatch (underpayment) never confirms the order: it goes to PAYMENT_REVIEW and the admin is alerted
- wrong currency / wrong gateway is also a mismatch
- payment for a non-existent order is ignored safely
- payment arriving for an order the customer already cancelled is refunded, not shipped

**Stripe flow**

- Stripe checkout.session.completed marks the order PAID (exactly once, replay-safe)
- Stripe webhook with a bad signature is rejected
- Stripe session expiry gives stock back at once
- Stripe: paid in the wrong amount => PAYMENT_REVIEW

**Abandoned checkouts, expiry and late payments**

- expired unpaid order: cancelled by the scheduler, stock + coupon returned
- webhook was lost: scheduler asks Razorpay, finds a captured payment, recovers the order instead of cancelling it
- gateway unreachable during reconciliation: order is NOT cancelled (never cancel on a guess)
- payment lands AFTER the hold expired and the order was cancelled: stock available => order is revived
- payment lands after expiry and the item sold out meanwhile: customer is refunded automatically

**Coupons**

- coupon with usage limit 1: 5 customers race, exactly one gets it
- per-user limit: same customer cannot use a coupon twice, even from two tabs at once
- percent coupon is capped, applied to the server subtotal, and the Razorpay amount includes it
- coupon rules: store restriction, expiry, minimum bag, unknown code
- discount on the .com store is in the order currency and Stripe total matches

_45 checks_

## Lifecycle: shipping, tracking, delivery, RTO, cancellation, refunds, returns


**Shipping (Shiprocket, domestic)**

- ship a paid order: courier booked, AWB saved, order is CRAFTING, GST invoice issued with a legal number, customer e-mailed once
- double-click / two admins: 6 parallel "Ship" requests => ONE courier order
- Shiprocket fails at the AWB step: nothing is lost, retry continues and does NOT create a second courier order
- Shiprocket rejects the order (e.g. wrong pickup name): admin gets a clear error, order stays shippable
- COD order: Shiprocket is told to collect exactly the order total (items + shipping + COD fee - discount)
- international order cannot go through the domestic courier API; manual shipment works and issues a zero-rated export invoice
- a cancelled / unpaid / delivered order can never be shipped

**Courier tracking webhook**

- webhook needs the secret token (missing / wrong => 401, nothing changes)
- journey: picked up -> in transit -> delivered; replays are harmless; late older events cannot move it backwards
- batch payload (array) is processed; garbage / empty payload is rejected
- COD delivered: cash collected is recorded (paidAt + event)
- RTO (customer refused) on COD: counted against the customer; two strikes switch COD off for that account; goods go back on the shelf
- RTO on a prepaid order: admin is alerted, refund stays a deliberate decision
- tracking update for an unknown AWB / order is ignored

**Cancellation**

- customer cancels a paid order before packing: stock back, full refund started, e-mail sent; cancelling twice is harmless
- customer cannot cancel once the order is being packed; somebody else's order is "not found"
- COD order cancelled by the customer: nothing to refund, stock back
- customer cancel through the API: IDOR safe, rate-limited path works
- admin cancels an order that is already booked with the courier: shipment cancelled at Shiprocket + customer refunded

**Refunds, credit notes**

- partial refunds add up, can never exceed what was paid, and the gateway receives idempotency keys
- two admins refund the same amount at the same moment => only one goes through
- gateway rejects the refund: it is logged as FAILED, admin is alerted, the order is not marked refunded, retry works
- refund webhooks: processed once even when delivered twice; a refund made by hand in the Razorpay dashboard is picked up
- refund webhook "failed" marks the refund FAILED so it can be retried
- Stripe refund path: full refund of an international order
- COD refund is manual: row is MANUAL_DUE, admin alerted, marking it paid completes it (once)
- credit note mirrors the invoice proportionally (GST reverses with the refund)

**Returns**

- return: request -> approve -> receive (restock) -> refund of the item value only; quantities cannot be over-returned
- returns: two simultaneous requests for the same unit => only one is accepted
- rejecting a return frees the units so the customer can ask again
- return refund subtracts the coupon share
- return rules: window closed, not delivered, other customer, non-returnable product

_32 checks_

## Accounts: e-mail login, sessions, addresses, Cash-on-Delivery phone check


**Login with e-mail OTP**

- request code -> e-mailed 6 digits (stored only as a hash) -> verify -> HttpOnly session cookie -> /me works
- anonymous /me is just { user: null }
- a wrong code 4 times is forgiven, the 5th wrong attempt locks the code even for the right answer
- guessing in parallel cannot beat the attempt limit
- a code works once only (replay after success fails)
- an expired code is refused with a clear message
- resend cooldown (30 s); a new code kills the old one
- no account enumeration: known and unknown e-mails get the same answer
- blocked / erased accounts get the same answer but no code is sent, and cannot log in
- bad e-mail addresses are refused
- too many code requests from one network are throttled
- e-mail failing to send: customer gets a retry message and the challenge is voided
- logout ends this device only; logout-all ends every device
- forged / expired / blocked sessions are rejected
- earlier guest orders with the same e-mail are attached to the account after the e-mail is proven

**Cash on Delivery: phone OTP and limits**

- full COD flow: SMS code -> phone verified -> COD order placed (no online payment taken, stock reserved)
- COD without a verified phone, or with a different phone than the verified one, is refused
- one customer cannot verify with a code that was sent for another customer's request
- COD OTP: login required, India store only, valid Indian mobile only, blocked accounts refused
- COD limits: max 2 open COD orders at a time; daily cap of 3; blocked after repeated refusals
- COD amount cap (₹25,000) and 5 parallel COD checkouts cannot slip past the open-order limit

**Customer account**

- addresses: save, default switching, region separation, limit, ownership
- orders: customers see only their own; order view exposes nothing internal
- profile: name is cleaned, unknown currency ignored, only the owner can read it
- data export contains only my data; account deletion is blocked while an order is open, then erases the login

**Infrastructure endpoints**

- rateLimit is atomic: 60 parallel hits on a limit of 10 let exactly 10 through
- rateLimit window resets
- health endpoint answers and reveals nothing sensitive
- cron endpoint: no secret / wrong secret => 401, right secret => runs every maintenance step
- pincode lookup: India store only, validates, never breaks checkout when the PIN service is down

_30 checks_

## Admin panel: orders, inventory, coupons, customers, invoices


**Admin access**

- every admin endpoint refuses visitors, customers, forged, tampered and expired cookies
- admin login: wrong passkey refused, 5 bad tries lock the network out (even for the right passkey), cookie is HttpOnly + SameSite=Strict
- admin login says "not configured" (503) instead of letting anyone in when no password is set

**Orders console**

- list: filters, search by order no / e-mail / payment id / gateway id / phone, pagination, attention queue
- list: strange search text never breaks the page (quotes, SQL, wildcards, NUL, very long)
- detail: what the admin may do depends on the order state

**Order actions**

- bad requests are refused cleanly: unknown action, unknown order, missing fields, wrong types
- note: saved on the order and visible to staff only
- manual shipment: tracking link must be http(s), order moves to CRAFTING with a GST invoice, customer is e-mailed, second try is refused
- ship through Shiprocket from the admin API; cannot ship an international order that way
- cancel: stock goes back, refund starts, customer e-mailed; cancelling again is refused; shipped orders cancel at the courier first
- refund: partial refunds add up and can never exceed what was paid; bad amounts are refused
- COD: cash order is delivered, refund is a manual bank transfer, "mark paid" completes it once
- payment review: wrong amount parks the order; admin accepts it (once) after checking the gateway
- delivered / RTO buttons: only for orders on their way; cannot jump from "paid"

**Returns (admin side)**

- customer request -> admin approve -> receive (stock back) -> refund; wrong order of steps is refused
- rejected returns free the unit; "refund incl. shipping" adds the delivery fee; no restock option leaves stock alone
- customer cannot return an order that is not delivered / not theirs (API level)

**Coupons**

- create: codes are upper-cased, duplicates / bad codes / bad numbers / bad dates refused; each rule is enforced at checkout
- edit / delete: used coupons cannot be renamed or deleted; unused ones can

**Inventory**

- pool stock: set / add / remove, never below zero, in-stock flag follows
- adding stock never wipes units that customers reserved meanwhile (add is atomic; set is a recount)
- per-size stock: sizes matched case-insensitively, unknown size refused, product switches between per-size and pool cleanly
- 20 admins removing 1 unit each from a stock of 10 at the same moment: exactly 10 succeed, stock ends at 0
- stock edits and customer checkouts at the same time never oversell

**Products (admin)**

- create: GST + weight fields, per-size stock must match the sizes, odd input refused, same name twice works
- update: stock cannot be changed here (old form copies cannot overwrite sales); price change does not touch placed orders; unknown id is 404
- delete: a product that was ordered can be removed and old orders / invoices stay intact; unknown id is 404

**Customers**

- list / search / detail; blocking a customer logs them out everywhere at once, unblocking lets them in again
- COD switch: blocking COD stops cash orders (online still works); unblocking resets the strike count
- guards: empty / wrong-type change, unknown customer, admin accounts cannot be edited here

**Invoices**

- admin can open any invoice; a customer only their own; visitors nothing

**System page**

- readiness checks, queues, scheduler heartbeat, FX status and audit trail
- actions: refresh rates, retry failed notifications, run maintenance now; unknown action refused
- the admin API is rate limited per network (600 requests a minute) so a stolen cookie cannot be used to scrape everything

_35 checks_

## Payments in depth: double payments, late payments, gateway down


**Back from Razorpay Checkout (browser verify)**

- paid: signature ok + captured => order PAID, e-mailed once; refresh / back-button / double call changes nothing
- browser verify and the Razorpay webhook land at the same moment: one payment, one e-mail, no duplicate refund
- forged / wrong signature, payment of another Razorpay order, unknown order: nothing is marked paid
- a Stripe / COD order can never be completed through the Razorpay endpoint
- payment only "authorized" (not captured yet): browser is told to wait (202); the webhook finishes it later
- Razorpay API is down while the browser verifies: 202 "still confirming"; nothing breaks; webhook completes it exactly once
- amount does not match the order: customer sees "under review" (not "paid"), order is parked for the owner
- customer pays after the 36-minute hold expired: item still there => order revived; item sold out meanwhile => told "refunding", money returned automatically

**Input checks and abuse**

- malformed requests are refused with 400, never a crash
- verify endpoint is rate limited per network (20 / minute); order status endpoint 60 / minute
- order status page: only status / amount / date; bad or unknown ids give clean 400 / 404

_11 checks_

## Extras: contact form, early-access list, enquiries, inbox, scheduler


**Early-access list (waitlist) - the sign-up is really saved**

- a new sign-up is stored, gets a server-made pass key and an e-mail with it
- pressing the button twice never creates a second pass and never leaks the first key
- a pass key sent by the browser is ignored; bad e-mail is refused; angle brackets are stripped
- sign-up spam from one address is rate limited

**Contact form - saved first, owner alerted, customer acknowledged**

- a message is stored, the owner is e-mailed and the customer gets an acknowledgement
- bots (honeypot) get a fake success but nothing is stored or sent
- invalid contact input is refused with a readable error and HTML is stripped
- contact spam from one address is rate limited
- corporate gifting enquiries now alert the owner too

**Admin inbox**

- inbox is admin-only and lists messages and the waitlist

**Public product list never exposes exact stock**

- stockCount is admin-only; availability is capped so competitors cannot read inventory

**Region info and legacy products**

- region API tells each store its own delivery fee, return window and support contact
- an older product without a size list can still be bought as "Free Size" and nothing else

**Scheduler never lets stuck orders block newer ones**

- orders the gateway cannot answer for step aside, so a newer expired order still gets cancelled

_14 checks_
