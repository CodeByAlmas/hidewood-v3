import type { Metadata } from 'next';
import LegalPage, { GrievanceBlock, SellerBlock, Section, List } from '@/components/legal/LegalPage';
import { config } from '@/lib/config';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = {
  title: 'Grievance Officer & Seller Details',
  description: 'How to raise a complaint, who handles it and how quickly we respond.',
};

export default function GrievancePage() {
  const email = config.grievance.email || config.seller.email;
  return (
    <LegalPage
      title="Grievance Officer & Seller Details"
      intro="If you are unhappy with an order, a payment, a refund or how your data is handled, tell us. Under India’s Consumer Protection (E-Commerce) Rules, 2020 we name a Grievance Officer who looks at every complaint."
    >
      <Section title="Seller details">
        <SellerBlock />
      </Section>

      <Section title="Grievance Officer">
        <GrievanceBlock />
        {!config.grievance.name && !email && <p>Please use the <a className="underline" href="/contact">contact page</a> and write “Grievance” in the subject.</p>}
        <List>
          <li>Write to {email ? <a className="underline" href={`mailto:${email}`}>{email}</a> : 'us'} with your order number (if any), your registered e-mail address and what went wrong. Screenshots and photos help.</li>
          <li>We acknowledge your complaint within <strong>48 hours</strong> and aim to resolve it within <strong>one month</strong> of receiving it.</li>
          <li>Complaints about personal data (access, correction, deletion) are handled the same way.</li>
        </List>
      </Section>

      <Section title="If you are still not satisfied">
        <List>
          <li>National Consumer Helpline: call <strong>1915</strong> or visit <a className="underline" href="https://consumerhelpline.gov.in" rel="noopener noreferrer" target="_blank">consumerhelpline.gov.in</a>.</li>
          <li>You can also file a complaint with the Consumer Commission online through <a className="underline" href="https://e-daakhil.nic.in" rel="noopener noreferrer" target="_blank">e-Daakhil</a>.</li>
        </List>
      </Section>
    </LegalPage>
  );
}
