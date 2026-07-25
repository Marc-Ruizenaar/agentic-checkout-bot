import { createCheckoutSession, isStripeEnabled } from '@/lib/stripe/client';
import { getOrder, getOrderPayUrl } from '@/lib/woocommerce/client';
import type { WooOrder } from '@/lib/woocommerce/types';

export async function createOrderPaymentLink(order: WooOrder): Promise<string> {
  if (!isStripeEnabled()) {
    return getOrderPayUrl(order);
  }

  const fullOrder = await getOrder(order.id);
  const customerEmail = fullOrder.billing?.email?.trim() || undefined;

  return createCheckoutSession(order, customerEmail);
}

export function isStripePaymentsEnabled(): boolean {
  return isStripeEnabled();
}
