import { NextRequest, NextResponse } from 'next/server';
import {
  getOrderIdFromCheckoutSession,
  getTransactionIdFromCheckoutSession,
  verifyStripeWebhook,
} from '@/lib/stripe/client';
import { markOrderPaid } from '@/lib/woocommerce/client';

export const runtime = 'nodejs';

export async function POST(request: NextRequest) {
  const signature = request.headers.get('stripe-signature');
  if (!signature) {
    return NextResponse.json({ error: 'Missing Stripe signature.' }, { status: 400 });
  }

  let event;

  try {
    const payload = await request.text();
    event = verifyStripeWebhook(payload, signature);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Invalid webhook payload.';
    console.error('[stripe webhook]', message);
    return NextResponse.json({ error: message }, { status: 400 });
  }

  try {
    if (event.type === 'checkout.session.completed') {
      const session = event.data.object;
      const orderId = getOrderIdFromCheckoutSession(session);

      if (orderId) {
        const transactionId = getTransactionIdFromCheckoutSession(session);
        await markOrderPaid(orderId, transactionId);
      }
    }
  } catch (error) {
    console.error('[stripe webhook]', error);
    return NextResponse.json({ error: 'Webhook handler failed.' }, { status: 500 });
  }

  return NextResponse.json({ received: true });
}
