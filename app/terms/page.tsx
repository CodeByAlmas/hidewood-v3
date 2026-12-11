import type { Metadata } from 'next';
import Link from 'next/link';
import LegalPage, { List, Section, SellerBlock, inr } from '@/components/legal/LegalPage';
import { config } from '@/lib/config';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = {
  title: 'Terms & Conditions',
  description: 'The rules for buying from our stores, in plain language.',
  alternates: { canonical: '/terms' },
  openGraph: {
    title: 'Terms & Conditions | HIDEWOOD',
    description: 'The rules for buying from our stores, in plain language.',
    url: '/terms',
    type: 'website',
  },
};

export default function TermsPage() {
  return (
    <LegalPage
      title="Terms & Conditions"
      intro="By browsing or buying on hidewood.in or hidewood.com you agree to these terms. Please read them together with our Shipping, Returns and Privacy pages."
    >
      <Section title="1. Who we are">
        <SellerBlock />
      </Section>

      <Section title="2. Two stores">
        <List>
          <li><strong>hidewood.in</strong> is for customers in India. Prices are in Indian rupees and include GST. We deliver only to addresses in India.</li>
          <li><strong>hidewood.com</strong> is for customers outside India. Prices are in US dollars, or in the currency you choose at checkout. We deliver only to the countries listed on the <Link href="/shipping-policy" className="underline">Shipping page</Link>. Addresses in India are not accepted on this store; please use hidewood.in.</li>
          <li>The two stores have their own price lists. You must use the store that matches your delivery address. We may cancel and refund an order that tries to get around this.</li>
        </List>
      </Section>

      <Section title="3. Your account">
        <List>
          <li>You sign in with a one-time code sent to your e-mail address. Keep your mailbox secure; anything done with your code is treated as done by you.</li>
          <li>Give accurate details. We may suspend an account that is used for fraud, abuse or repeated order refusals.</li>
        </List>
      </Section>

      <Section title="4. Products and prices">
        <List>
          <li>Leather is a natural material: grain, shade and small marks vary from piece to piece, and screens show colours differently. These are not defects.</li>
          <li>The price you see in your bag at checkout, including delivery and any fee, is the price you pay. We calculate it on our server when you place the order.</li>
          <li>If a price is obviously wrong (for example a typing error) we may cancel the order and refund you in full, even after you have paid.</li>
          <li>To keep stock fair, an order may contain at most {config.maxQtyPerLine} units of one item and {config.maxUnitsPerOrder} units in total.</li>
          <li>An order is confirmed only when your payment is received (online) or your phone number is verified (Cash on Delivery). If an item cannot be supplied after you have paid, we refund the full amount.</li>
        </List>
      </Section>

      <Section title="5. Payment">
        <List>
          <li>Online payments are processed by Razorpay (India and supported international currencies). We never see your card or bank details.</li>
          <li>Items stay reserved for you for about half an hour while you pay. If payment is not completed in that time the order expires and the items go back on sale.</li>
          <li>If you are charged but the order cannot be confirmed, or you are charged twice, the money is refunded automatically. See <Link href="/returns" className="underline">Returns &amp; Refunds</Link>.</li>
          <li><strong>Cash on Delivery</strong> is available only in India, up to {inr(config.codMaxInr)} per order, after your mobile number is verified. We may refuse or switch off Cash on Delivery for customers who have refused delivery before, or who have too many open orders.</li>
          <li>Coupons are valid only under the conditions shown with them (for example minimum order value, validity period and number of uses). A coupon used against its conditions can be withdrawn and the discount reversed.</li>
        </List>
      </Section>

      <Section title="6. Taxes and invoices">
        <p>Indian prices include GST and every order gets a GST invoice, which you can download from My Account. International orders are exports; import duties, VAT and customs charges of the destination country are not included and are the buyer’s responsibility.</p>
      </Section>

      <Section title="7. Delivery, returns and cancellations">
        <p>These are described in full on the <Link href="/shipping-policy" className="underline">Shipping</Link> and <Link href="/returns" className="underline">Returns &amp; Refunds</Link> pages, which are part of these terms. Our craftsmanship warranty is described on the Returns page.</p>
      </Section>

      <Section title="8. What you must not do">
        <List>
          <li>Use bots, scripts or other automatic means to buy, to scrape the site or to overload it.</li>
          <li>Try to change prices, quantities, payment status or the store or country rules, or to get around any security measure.</li>
          <li>Give false delivery details, place orders you do not intend to accept, or misuse returns and refunds.</li>
          <li>Copy our photographs, text, designs or brand without our written permission. All content on the site belongs to us or our licensors.</li>
        </List>
        <p>We may cancel orders, refund them and close accounts that break these rules, and take legal action where the law allows.</p>
      </Section>

      <Section title="9. Our responsibility">
        <p>We take care to describe and make our products accurately. Nothing in these terms limits your rights under consumer protection law. Beyond that, and as far as the law allows, our liability for any order is limited to the amount you paid for it, and we are not liable for delays or failures caused by events outside our reasonable control (for example natural disasters, strikes, courier or network failures, customs holds or government action).</p>
      </Section>

      <Section title="10. Law and disputes">
        <p>These terms are governed by the laws of India. Please first write to our <Link href="/grievance" className="underline">Grievance Officer</Link>; most problems are solved that way. If a dispute cannot be settled, the courts at our registered office in India have jurisdiction, but this does not take away your right as a consumer to approach the Consumer Commission where you live or work.</p>
      </Section>

      <Section title="11. Changes">
        <p>We may update these terms. The version published here on the date of your order applies to that order.</p>
      </Section>
    </LegalPage>
  );
}
