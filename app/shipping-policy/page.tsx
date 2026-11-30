import type { Metadata } from 'next';
import Link from 'next/link';
import LegalPage, { List, Section, inr, usd } from '@/components/legal/LegalPage';
import { config } from '@/lib/config';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = {
  title: 'Shipping & Delivery',
  description: 'Where we deliver, what delivery costs, how long it takes and what happens if a parcel cannot be delivered.',
};

function countryNames(codes: string[]): string {
  try {
    const dn = new Intl.DisplayNames(['en'], { type: 'region' });
    return codes.map((c) => dn.of(c) || c).join(', ');
  } catch {
    return codes.join(', ');
  }
}

export default function ShippingPolicyPage() {
  return (
    <LegalPage
      title="Shipping & Delivery"
      intro="We run two stores from one workshop. hidewood.in delivers within India and shows prices in rupees. hidewood.com delivers internationally and shows prices in US dollars or the currency you choose."
    >
      <Section title="1. Delivering in India (hidewood.in)">
        <List>
          <li>We deliver to every PIN code our courier partners serve. Enter your PIN code at checkout; if it cannot be served you will see a message before you pay.</li>
          <li><strong>Dispatch:</strong> orders are packed and handed to the courier within 1–2 working days after the order is confirmed.</li>
          <li><strong>Delivery time:</strong> usually 3–7 working days after dispatch (metros are often faster, remote areas can take longer). These are estimates, not guarantees.</li>
          <li><strong>Delivery charge:</strong> {inr(config.shippingFeeInInr)} per order. Orders of {inr(config.freeShippingInInr)} or more (after any discount) are delivered free.</li>
          <li><strong>Cash on Delivery</strong> is available for serviceable PIN codes on orders up to {inr(config.codMaxInr)}{config.codFeeInr > 0 ? `, with a Cash on Delivery fee of ${inr(config.codFeeInr)}` : ', at no extra fee'}. To stop fake orders we first confirm your mobile number with a 6-digit SMS code, and we limit how many Cash on Delivery orders can be open at the same time ({config.codMaxOpenOrders}) or placed in a day ({config.codMaxPerDay}).</li>
        </List>
      </Section>

      <Section title="2. Delivering internationally (hidewood.com)">
        <List>
          <li><strong>Countries:</strong> {countryNames(config.shipCountries)}. Orders to India are not accepted on hidewood.com; please order on hidewood.in instead.</li>
          <li><strong>Dispatch:</strong> within 1–2 working days after the order is confirmed.</li>
          <li><strong>Delivery time:</strong> usually 7–15 working days after dispatch, depending on the country and customs. These are estimates, not guarantees.</li>
          <li><strong>Shipping charge:</strong> {usd(config.shippingFeeGlobalUsd)} per order (shown in the currency you pay in). Orders of {usd(config.freeShippingGlobalUsd)} or more (after any discount) ship free.</li>
          <li><strong>Duties and taxes:</strong> prices do not include import duty, VAT/GST or other charges levied by the destination country. These are set by customs, are not controlled by us, and must be paid by the buyer, normally to the courier on delivery. Parcels can be delayed while customs clears them.</li>
          <li>Please give a complete address and a phone number that works: couriers and customs often need them.</li>
        </List>
      </Section>

      <Section title="3. Tracking your order">
        <p>When your parcel is handed to the courier we e-mail you the courier name and tracking number. You can also see the live status any time under <strong>My Account → Orders</strong>.</p>
      </Section>

      <Section title="4. If delivery fails">
        <p>If the courier cannot deliver (wrong address, no one available, phone unreachable or parcel refused), the parcel is returned to us. We will contact you to send it again or to refund the order. See <Link href="/returns" className="underline">Returns &amp; Refunds</Link> for what is refunded.</p>
      </Section>

      <Section title="5. Damaged in transit">
        <p>Please check the parcel when it arrives. If it is damaged or the wrong item, photograph the box and the item and write to us within the return window so we can fix it quickly. Do not accept a parcel that is visibly tampered with without noting it for the courier.</p>
      </Section>

      <Section title="6. Questions">
        <p>Write to us from the <Link href="/contact" className="underline">contact page</Link>{config.seller.email ? <> or at <a className="underline" href={`mailto:${config.seller.email}`}>{config.seller.email}</a></> : null}.</p>
      </Section>
    </LegalPage>
  );
}
