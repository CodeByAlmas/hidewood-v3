import type { Metadata } from 'next';
import Link from 'next/link';
import LegalPage, { List, Section } from '@/components/legal/LegalPage';
import { config } from '@/lib/config';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = {
  title: 'Returns, Refunds & Cancellations',
  description: 'How to cancel an order, return an item and get your money back.',
};

export default function ReturnsPage() {
  const days = config.returnWindowDays;
  return (
    <LegalPage
      title="Returns, Refunds & Cancellations"
      intro="We want you to be happy with what you buy. This page explains, step by step, how to cancel an order, how to return an item and when your money comes back."
    >
      <Section title="1. Cancelling an order">
        <List>
          <li>You can cancel an order yourself from <strong>My Account → Orders</strong> until we start packing it. After that the parcel is on its way to the courier and can no longer be cancelled, but you can still return it once it is delivered (see section 2).</li>
          <li><strong>Paid online:</strong> the full amount is refunded automatically to the card, UPI or bank account you paid with. You get an e-mail when the refund is started.</li>
          <li><strong>Cash on Delivery:</strong> you have not paid anything, so there is nothing to refund.</li>
          <li>If you are not logged in or cannot cancel, write to us as soon as possible with your order number and we will try to stop the shipment.</li>
        </List>
      </Section>

      <Section title={`2. Returning an item (within ${days} days of delivery)`}>
        <List>
          <li>Returns are accepted for <strong>delivered</strong> orders within <strong>{days} days of the delivery date</strong>.</li>
          <li>The item must be unused, in its original condition and packaging, with tags and accessories. Items that show wear, stains, cuts, scratches or alterations may be refused or refunded only in part.</li>
          <li>Items marked <strong>Final Sale</strong> (made-to-order or personalised pieces) cannot be returned unless they arrive damaged or are not what you ordered.</li>
          <li><strong>How to return:</strong> open <strong>My Account → Orders</strong>, choose the order, press <em>Return items</em>, select the items and tell us the reason (defective or damaged, wrong item, size or fit, different from the photos, changed my mind, other). You can follow the status of your return on the same page.</li>
          <li>Our team reviews every request. If it is approved we arrange the pick-up or tell you where to send the parcel. If it is declined, we tell you why.</li>
          <li>Once the item reaches our workshop and has been checked, we start your refund.</li>
        </List>
      </Section>

      <Section title="3. Refunds">
        <List>
          <li><strong>Amount:</strong> the price of the returned items, minus the share of any coupon discount you used on them. Original shipping charges are refunded only when the return is because we sent a wrong, damaged or defective item. A Cash on Delivery fee, if one was charged, is not refunded.</li>
          <li><strong>Prepaid orders</strong> are refunded to the original payment method. We start the refund within 2–3 working days after the returned item has been checked; banks and card issuers then usually take 5–7 working days (sometimes up to 10 for international cards) to show it on your statement.</li>
          <li><strong>Cash on Delivery orders</strong> are refunded by bank transfer or UPI. We will e-mail you to ask for the account or UPI ID, and pay within 5–7 working days after that.</li>
          <li><strong>International orders</strong> are refunded in the currency you paid in. Import duties and taxes collected by your country’s customs are not collected by us and cannot be refunded by us; ask the customs authority about reclaiming them.</li>
          <li>If a refund is partial (for example because an item was used), we explain why in the e-mail we send you.</li>
        </List>
      </Section>

      <Section title="4. If something went wrong with a payment">
        <List>
          <li>If money was taken from you but the order could not be confirmed (for example the last piece sold out while you were paying, or the payment arrived after the order expired), the full amount is refunded automatically to the original payment method and you receive an e-mail. Please allow 5–7 working days.</li>
          <li>If you were charged twice for the same order, the extra payment is refunded in the same way.</li>
          <li>If you do not see a refund after 10 working days, write to us with your order number and the payment reference.</li>
        </List>
      </Section>

      <Section title="5. Parcels that could not be delivered">
        <List>
          <li>If the courier cannot deliver (wrong or incomplete address, phone unreachable, or the parcel is refused) the parcel returns to us. We contact you to send it again, or refund the order value minus the shipping cost we incurred.</li>
          <li>For Cash on Delivery, repeatedly refused or undelivered parcels mean Cash on Delivery may be switched off for your account; you can still pay online.</li>
        </List>
      </Section>

      <Section title="6. Craftsmanship warranty">
        <p>We stand behind how our products are made. If you find a manufacturing defect in normal use (for example stitching that comes apart or a faulty buckle or other hardware), write to us with your order number and clear photos. After inspection we will repair, replace or refund the item.</p>
        <p>Normal wear and tear, natural variation in leather, damage from misuse, water, chemicals, heat or improper care, and repairs or changes made by anyone other than us are not covered. This warranty is in addition to your rights under consumer law, which are not affected.</p>
      </Section>

      <Section title="7. Need help?">
        <p>
          Write to {config.seller.email ? <a className="underline" href={`mailto:${config.seller.email}`}>{config.seller.email}</a> : 'us'} through the <Link href="/contact" className="underline">contact page</Link>
          {config.seller.phone ? <> or call {config.seller.phone}</> : null}. If you are not satisfied with our reply, see our <Link href="/grievance" className="underline">grievance officer</Link> page.
        </p>
      </Section>
    </LegalPage>
  );
}
