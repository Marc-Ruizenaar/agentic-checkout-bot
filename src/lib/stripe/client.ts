import Stripe from 'stripe';
import type { WooOrder } from '@/lib/woocommerce/types';

function getStripeSecretKey(): string {
  const key = process.env.STRIPE_SECRET_KEY?.trim();
  if (!key) {
    throw new Error('Missing STRIPE_SECRET_KEY.');
  }
  return key;
}

export function isStripeEnabled(): boolean {
  return Boolean(process.env.STRIPE_SECRET_KEY?.trim());
}

export function getStripeClient(): Stripe {
  return new Stripe(getStripeSecretKey());
}

function getPaymentCurrency(): string {
  return (process.env.STRIPE_CURRENCY ?? 'eur').toLowerCase();
}

function getCheckoutUrls(orderId: number): { success: string; cancel: string } {
  const storeUrl = process.env.WC_STORE_URL?.replace(/\/$/, '');

  const success =
    process.env.STRIPE_SUCCESS_URL?.trim() ??
    (storeUrl
      ? `${storeUrl}/checkout/order-received/?utm_source=telegram&order_id=${orderId}`
      : `https://example.com/checkout/success?order_id=${orderId}`);

  const cancel =
    process.env.STRIPE_CANCEL_URL?.trim() ??
    (storeUrl ? `${storeUrl}/cart/?utm_source=telegram` : 'https://example.com/cart');

  return { success, cancel };
}

function lineItemUnitAmount(total: string, quantity: number): number {
  const lineTotal = Number(total);
  if (!Number.isFinite(lineTotal) || lineTotal <= 0) {
    throw new Error(`Invalid line item total: ${total}`);
  }

  const unitAmount = Math.round((lineTotal / quantity) * 100);
  if (unitAmount <= 0) {
    throw new Error(`Invalid unit amount for quantity ${quantity}.`);
  }

  return unitAmount;
}

export async function createCheckoutSession(
  order: WooOrder,
  customerEmail?: string,
): Promise<string> {
  const stripe = getStripeClient();
  const currency = getPaymentCurrency();
  const { success, cancel } = getCheckoutUrls(order.id);

  const session = await stripe.checkout.sessions.create({
    mode: 'payment',
    success_url: success,
    cancel_url: cancel,
    customer_email: customerEmail,
    automatic_payment_methods: {
      enabled: true,
    },
    metadata: {
      woo_order_id: String(order.id),
      woo_order_key: order.order_key,
    },
    payment_intent_data: {
      metadata: {
        woo_order_id: String(order.id),
        woo_order_key: order.order_key,
      },
    },
    line_items: order.line_items.map((item) => ({
      quantity: item.quantity,
      price_data: {
        currency,
        unit_amount: lineItemUnitAmount(item.total, item.quantity),
        product_data: {
          name: item.name,
        },
      },
    })),
  });

  if (!session.url) {
    throw new Error('Stripe did not return a checkout URL.');
  }

  return session.url;
}

export function verifyStripeWebhook(
  payload: string,
  signature: string,
): Stripe.Event {
  const secret = process.env.STRIPE_WEBHOOK_SECRET?.trim();
  if (!secret) {
    throw new Error('Missing STRIPE_WEBHOOK_SECRET.');
  }

  return getStripeClient().webhooks.constructEvent(payload, signature, secret);
}

export function getOrderIdFromCheckoutSession(session: Stripe.Checkout.Session): number | null {
  const raw = session.metadata?.woo_order_id;
  if (!raw) return null;

  const orderId = Number(raw);
  return Number.isFinite(orderId) && orderId > 0 ? orderId : null;
}

export function getTransactionIdFromCheckoutSession(
  session: Stripe.Checkout.Session,
): string {
  if (typeof session.payment_intent === 'string') {
    return session.payment_intent;
  }

  if (session.payment_intent && typeof session.payment_intent === 'object') {
    return session.payment_intent.id;
  }

  return session.id;
}
