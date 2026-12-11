import type { Metadata } from 'next';
import Link from 'next/link';
import LegalPage, { List, Section, SellerBlock } from '@/components/legal/LegalPage';
import { config } from '@/lib/config';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = {
  title: 'Privacy Policy',
  description: 'What personal data we collect, why, who we share it with and how you can control it.',
  alternates: { canonical: '/privacy' },
  openGraph: {
    title: 'Privacy Policy | HIDEWOOD',
    description: 'What personal data we collect, why, who we share it with and how you can control it.',
    url: '/privacy',
    type: 'website',
  },
};

export default function PrivacyPage() {
  return (
    <LegalPage
      title="Privacy Policy"
      intro="We collect only what we need to take your order, deliver it and keep the store safe. This policy explains what that is, who sees it and what you can do about it. It applies to hidewood.in and hidewood.com."
    >
      <Section title="1. Who is responsible for your data">
        <p>The seller named below decides why and how your personal data is used (the “data fiduciary” under India’s Digital Personal Data Protection Act, 2023, and the “controller” under the EU/UK GDPR).</p>
        <SellerBlock />
        <p>Questions or requests about your data: <Link href="/grievance" className="underline">Grievance Officer</Link>{config.grievance.email ? <> (<a className="underline" href={`mailto:${config.grievance.email}`}>{config.grievance.email}</a>)</> : null}.</p>
      </Section>

      <Section title="2. What we collect">
        <List>
          <li><strong>Account:</strong> your e-mail address (you sign in with a one-time code sent to it), name, and phone number if you give one.</li>
          <li><strong>Orders:</strong> what you bought, delivery name, address, phone number, order and payment status, invoices, returns and refunds.</li>
          <li><strong>Payments:</strong> card, UPI and bank details are entered on our payment partner’s secure pages (Razorpay). We never see or store your full card number, CVV, UPI PIN or net-banking password. We receive only the payment status and a reference.</li>
          <li><strong>Cash on Delivery verification:</strong> your mobile number and the SMS code we send to confirm it.</li>
          <li><strong>Messages and sign-ups:</strong> what you write to us through the contact, corporate-gifting or early-access forms.</li>
          <li><strong>Technical data:</strong> IP address, browser and device type and security logs, used to prevent fraud, bots and abuse and to limit repeated requests.</li>
        </List>
      </Section>

      <Section title="3. Why we use it">
        <List>
          <li>To create your account, take and deliver your orders, collect payment and handle returns and refunds (needed to perform our contract with you).</li>
          <li>To issue GST invoices and keep the accounting records the law requires (legal obligation).</li>
          <li>To send service messages: login codes, order confirmation, shipping updates, refund and return updates (needed to run your order).</li>
          <li>To detect fake or fraudulent orders, protect accounts and keep the site working (our legitimate interest in security).</li>
          <li>To answer your questions.</li>
          <li>To send you news and offers only if you have opted in. You can switch this off at any time in <strong>My Account → Profile</strong> or with the link in the e-mail.</li>
        </List>
      </Section>

      <Section title="4. Who we share it with">
        <p>We do not sell your personal data. We share it only with the companies that help us serve you, and only what they need:</p>
        <List>
          <li><strong>Payment provider</strong> (Razorpay) to take and refund payments.</li>
          <li><strong>Logistics partners</strong> (Shiprocket and the couriers it books) to deliver and return parcels: your name, phone number, address and order contents.</li>
          <li><strong>E-mail and SMS providers</strong> to deliver login codes and order messages.</li>
          <li><strong>Bot protection</strong> (Cloudflare Turnstile) on the login and verification steps, where enabled.</li>
          <li><strong>Hosting and database providers</strong> that store our data on our behalf.</li>
          <li><strong>Authorities</strong> when the law requires it, for example tax or court orders.</li>
        </List>
        <p>Some of these providers operate outside your country, including in India, the United States and the European Union. We use providers that protect data to a standard comparable to this policy.</p>
      </Section>

      <Section title="5. Cookies and similar storage">
        <p>We use only what the store needs to work:</p>
        <List>
          <li>a secure sign-in cookie that keeps you logged in;</li>
          <li>your browser’s local storage for your bag, favourites, chosen currency and a one-time code that stops an order being placed twice if you press the button twice.</li>
        </List>
        <p>We do not set advertising or tracking cookies. If we add analytics in future, we will update this page and ask for your consent where the law requires it.</p>
      </Section>

      <Section title="6. How long we keep it">
        <List>
          <li><strong>Login codes</strong> expire after minutes and are deleted soon after; sign-in sessions expire automatically.</li>
          <li><strong>Orders, invoices and payment records</strong> are kept for the period the tax and accounting laws require (generally up to 8 years in India), even if you delete your account.</li>
          <li><strong>Account details</strong> are kept until you delete your account.</li>
          <li><strong>Messages and early-access sign-ups</strong> are kept for as long as they are needed to answer you or to run the drop, and are deleted on request.</li>
        </List>
      </Section>

      <Section title="7. Your rights and how to use them">
        <List>
          <li><strong>See and download your data:</strong> My Account → Profile → Download my data.</li>
          <li><strong>Correct it:</strong> change your name, phone and saved addresses in My Account.</li>
          <li><strong>Delete your account:</strong> My Account → Profile → Delete account. We remove your login, saved addresses and verified phone numbers and anonymise your profile. Order and invoice records are retained as the law requires, but are no longer linked to a login. Deletion is not possible while an order is still in progress.</li>
          <li><strong>Stop marketing:</strong> switch it off in My Account → Profile at any time.</li>
          <li><strong>Other requests</strong> (objection, restriction, portability, nominating someone to act for you, withdrawing consent): write to the Grievance Officer. We reply within 30 days.</li>
          <li>You may also complain to the Data Protection Board of India or, if you live in the EU/UK, to your local data protection authority.</li>
        </List>
      </Section>

      <Section title="8. Security">
        <p>All traffic is encrypted with HTTPS. Sign-in uses one-time codes instead of passwords, so there is no password to steal or reuse. Codes are short-lived and single-use, repeated attempts are rate-limited, access to administration is restricted, and our database provider encrypts stored data. No system is perfectly secure; if a breach affects your data we will tell you and the authorities as the law requires.</p>
      </Section>

      <Section title="9. Children">
        <p>The store is not meant for anyone under 18 and we do not knowingly collect data from children. If you think a child has given us data, write to us and we will delete it.</p>
      </Section>

      <Section title="10. Changes">
        <p>If we change this policy in a way that matters, we will update the date at the top and, where appropriate, tell you by e-mail.</p>
      </Section>
    </LegalPage>
  );
}
