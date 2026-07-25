import demoProducts from './demo-products.json';
import demoCustomers from './demo-customers.json';
import { phonesMatch } from '../phone';
import type { WooAddress, WooCustomer, WooOrder, WooOrderLineItem, WooProduct } from './types';

type DemoCustomerRecord = WooCustomer & { phone: string };

const demoState = globalThis as typeof globalThis & {
  __demoOrders?: Map<number, WooOrder>;
  __demoOrderSeq?: number;
};

function orders(): Map<number, WooOrder> {
  if (!demoState.__demoOrders) {
    demoState.__demoOrders = new Map();
    demoState.__demoOrderSeq = 1000;
  }
  return demoState.__demoOrders;
}

function nextOrderId(): number {
  demoState.__demoOrderSeq = (demoState.__demoOrderSeq ?? 1000) + 1;
  return demoState.__demoOrderSeq;
}

export function isDemoMode(): boolean {
  const storeUrl = process.env.WC_STORE_URL?.trim();
  const key = process.env.WC_CONSUMER_KEY?.trim();
  const secret = process.env.WC_CONSUMER_SECRET?.trim();
  return !storeUrl || !key || !secret;
}

export function searchDemoProducts(query: string, limit = 5): WooProduct[] {
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);

  const scored = demoProducts
    .map((product) => {
      const haystack = `${product.name} ${product.sku}`.toLowerCase();
      const matches = terms.filter((term) => haystack.includes(term)).length;
      return { product, matches };
    })
    .filter(({ matches }) => matches > 0)
    .sort((a, b) => b.matches - a.matches);

  return scored.slice(0, limit).map(({ product }) => product);
}

export function findDemoCustomerByPhone(phone: string): WooCustomer | null {
  const customers = demoCustomers as DemoCustomerRecord[];
  const match = customers.find(
    (customer) =>
      phonesMatch(customer.phone, phone) ||
      (customer.billing.phone ? phonesMatch(customer.billing.phone, phone) : false),
  );

  return match ?? null;
}

export function createDemoPendingOrder(
  lineItems: WooOrderLineItem[],
  _address: WooAddress,
): WooOrder {
  const orderLineItems = lineItems.map((item) => {
    const product = demoProducts.find((p) => p.id === item.product_id);
    if (!product) {
      throw new Error(`Demo product ${item.product_id} not found.`);
    }

    const total = (Number(product.price) * item.quantity).toFixed(2);
    return { name: product.name, quantity: item.quantity, total };
  });

  const total = orderLineItems
    .reduce((sum, item) => sum + Number(item.total), 0)
    .toFixed(2);

  const id = nextOrderId();
  const order: WooOrder = {
    id,
    order_key: `demo_${id}`,
    status: 'pending',
    total,
    line_items: orderLineItems,
  };

  orders().set(id, order);
  return order;
}

export function confirmDemoOrder(orderId: number): WooOrder {
  const order = orders().get(orderId);
  if (!order) {
    throw new Error(`Demo order #${orderId} not found.`);
  }

  const confirmed = { ...order, status: 'on-hold' };
  orders().set(orderId, confirmed);
  return confirmed;
}

export function cancelDemoOrder(orderId: number): WooOrder {
  const order = orders().get(orderId);
  if (!order) {
    throw new Error(`Demo order #${orderId} not found.`);
  }

  const cancelled = { ...order, status: 'cancelled' };
  orders().set(orderId, cancelled);
  return cancelled;
}

export function getDemoOrder(orderId: number): WooOrder {
  const order = orders().get(orderId);
  if (!order) {
    throw new Error(`Demo order #${orderId} not found.`);
  }

  return order;
}

export function markDemoOrderPaid(orderId: number, _transactionId: string): WooOrder {
  const order = orders().get(orderId);
  if (!order) {
    throw new Error(`Demo order #${orderId} not found.`);
  }

  const paid = { ...order, status: 'processing' };
  orders().set(orderId, paid);
  return paid;
}

export function getDemoOrderPayUrl(order: WooOrder): string {
  return `https://demo.example.com/checkout/order-pay/${order.id}?key=${order.order_key}`;
}
