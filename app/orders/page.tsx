import { redirect } from 'next/navigation';

/** The old "orders" page was a demo that stored an e-mail in the browser. Real orders live in the customer's account. */
export default function OrdersRedirect() {
  redirect('/account/orders');
}
