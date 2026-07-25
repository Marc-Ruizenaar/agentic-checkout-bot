import { request as httpsRequest } from 'node:https';
import { URL } from 'node:url';
import {
  cancelDemoOrder,
  confirmDemoOrder,
  createDemoPendingOrder,
  findDemoCustomerByPhone,
  getDemoOrderPayUrl,
  getDemoOrder,
  isDemoMode,
  markDemoOrderPaid,
  searchDemoProducts,
} from './demo';
import { isStripeEnabled } from '../stripe/client';
import { postcodesMatch } from '../postcode';
import { phonesMatch } from '../phone';
import type {
  WooAddress,
  WooCustomer,
  WooCustomerAddress,
  WooOrder,
  WooOrderLineItem,
  WooProduct,
  WooProductImage,
} from './types';

type WooProductApi = Omit<WooProduct, 'images'> & {
  images?: WooProductImage[];
};

function getConfig() {
  const storeUrl = process.env.WC_STORE_URL?.replace(/\/$/, '');
  const key = process.env.WC_CONSUMER_KEY;
  const secret = process.env.WC_CONSUMER_SECRET;

  if (!storeUrl || !key || !secret) {
    throw new Error('Missing WooCommerce env vars (WC_STORE_URL, WC_CONSUMER_KEY, WC_CONSUMER_SECRET).');
  }

  return { storeUrl, key, secret };
}

function authHeader(key: string, secret: string): string {
  return `Basic ${Buffer.from(`${key}:${secret}`).toString('base64')}`;
}

async function insecureHttpsFetch(url: string, init?: RequestInit): Promise<Response> {
  const target = new URL(url);
  const method = init?.method ?? 'GET';
  const body =
    typeof init?.body === 'string'
      ? init.body
      : init?.body
        ? String(init.body)
        : undefined;
  const headers = init?.headers as Record<string, string> | undefined;

  return new Promise((resolve, reject) => {
    const req = httpsRequest(
      {
        protocol: target.protocol,
        hostname: target.hostname,
        port: target.port || 443,
        path: `${target.pathname}${target.search}`,
        method,
        headers,
        rejectUnauthorized: false,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => {
          resolve(
            new Response(Buffer.concat(chunks), {
              status: res.statusCode ?? 500,
              headers: res.headers as HeadersInit,
            }),
          );
        });
      },
    );

    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

async function storeFetch(
  apiPath: string,
  init?: RequestInit,
): Promise<Response> {
  const { storeUrl, key, secret } = getConfig();
  const url = `${storeUrl}${apiPath}`;
  const headers = {
    Authorization: authHeader(key, secret),
    'Content-Type': 'application/json',
    ...init?.headers,
  };

  if (process.env.WC_INSECURE_TLS === '1') {
    return insecureHttpsFetch(url, { ...init, headers, cache: 'no-store' });
  }

  return fetch(url, {
    ...init,
    headers,
    cache: 'no-store',
  });
}

async function wcFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await storeFetch(`/wp-json/wc/v3${path}`, init);

  if (!response.ok) {
    const body = await response.text();
    throw new Error(`WooCommerce ${response.status}: ${body.slice(0, 300)}`);
  }

  return response.json() as Promise<T>;
}

async function wpFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await storeFetch(`/wp-json/wp/v2${path}`, init);

  if (!response.ok) {
    const body = await response.text();
    throw new Error(`WordPress ${response.status}: ${body.slice(0, 300)}`);
  }

  return response.json() as Promise<T>;
}

async function wcFetchOptional<T>(path: string): Promise<T | null> {
  const response = await storeFetch(`/wp-json/wc/v3${path}`);

  if (response.status === 404) {
    return null;
  }

  if (!response.ok) {
    const body = await response.text();
    throw new Error(`WooCommerce ${response.status}: ${body.slice(0, 300)}`);
  }

  return response.json() as Promise<T>;
}

function customerPhones(customer: WooCustomer): string[] {
  const phones = [customer.billing.phone, customer.shipping.phone].filter(
    (phone): phone is string => Boolean(phone?.trim()),
  );

  return phones;
}

async function listCustomers(page: number, perPage = 100): Promise<WooCustomer[]> {
  const params = new URLSearchParams({
    per_page: String(perPage),
    page: String(page),
  });

  return wcFetch<WooCustomer[]>(`/customers?${params}`);
}

export async function findCustomerByPhone(phone: string): Promise<WooCustomer | null> {
  if (isDemoMode()) {
    return findDemoCustomerByPhone(phone);
  }

  const maxPages = 10;

  for (let page = 1; page <= maxPages; page += 1) {
    const customers = await listCustomers(page);

    for (const customer of customers) {
      for (const storedPhone of customerPhones(customer)) {
        if (phonesMatch(storedPhone, phone)) {
          return customer;
        }
      }
    }

    if (customers.length < 100) {
      break;
    }
  }

  return null;
}

export async function searchProducts(query: string, limit = 5): Promise<WooProduct[]> {
  if (isDemoMode()) {
    return searchDemoProducts(query, limit);
  }

  const params = new URLSearchParams({
    search: query,
    per_page: String(limit),
    status: 'publish',
  });

  const products = await wcFetch<WooProductApi[]>(`/products?${params}`);

  return products.map((product) => ({
    id: product.id,
    name: product.name,
    sku: product.sku,
    price: product.price,
    stock_status: product.stock_status,
    images: product.images ?? [],
  }));
}

export function getProductImageUrl(product: WooProduct): string | undefined {
  return product.images[0]?.src;
}

function addressFromCustomer(customer: WooCustomer, phone?: string): WooAddress {
  const source =
    customer.shipping.address_1?.trim() ? customer.shipping : customer.billing;

  return {
    first_name: source.first_name?.trim() || customer.first_name,
    last_name: source.last_name?.trim() || customer.last_name,
    address_1: source.address_1?.trim() || '',
    city: source.city?.trim() || '',
    postcode: source.postcode?.trim() || '',
    country: source.country?.trim() || 'NL',
    email: customer.email || customer.billing.email?.trim() || getDemoAddress().email,
    phone: phone || customer.billing.phone?.trim(),
  };
}

function customerPostcodes(customer: WooCustomer): string[] {
  return [customer.billing.postcode, customer.shipping.postcode].filter(
    (postcode): postcode is string => Boolean(postcode?.trim()),
  );
}

export async function verifyCustomerByPhoneAndPostcode(
  phone: string,
  postcode: string,
): Promise<{ customer: WooCustomer; address: WooAddress } | null> {
  const customer = await findCustomerByPhone(phone);
  if (!customer) return null;

  const verified = customerPostcodes(customer).some((storedPostcode) =>
    postcodesMatch(storedPostcode, postcode),
  );
  if (!verified) return null;

  return {
    customer,
    address: addressFromCustomer(customer, phone),
  };
}

export async function resolveShippingAddress(phone?: string): Promise<{
  address: WooAddress;
  customerId?: number;
  matchedAccount: boolean;
}> {
  if (!phone) {
    return { address: getDemoAddress(), matchedAccount: false };
  }

  const customer = await findCustomerByPhone(phone);
  if (!customer) {
    return { address: getDemoAddress(), matchedAccount: false };
  }

  return {
    address: addressFromCustomer(customer, phone),
    customerId: customer.id,
    matchedAccount: true,
  };
}

export async function getOrder(orderId: number): Promise<WooOrder & { billing?: WooCustomerAddress }> {
  if (isDemoMode()) {
    return getDemoOrder(orderId);
  }

  return wcFetch<WooOrder & { billing?: WooCustomerAddress }>(`/orders/${orderId}`);
}

export async function createPendingOrder(
  lineItems: WooOrderLineItem[],
  address: WooAddress,
  customerId?: number,
): Promise<WooOrder> {
  if (isDemoMode()) {
    return createDemoPendingOrder(lineItems, address);
  }

  return wcFetch<WooOrder>('/orders', {
    method: 'POST',
    body: JSON.stringify({
      customer_id: customerId ?? 0,
      payment_method: isStripeEnabled() ? 'stripe' : 'bacs',
      payment_method_title: isStripeEnabled() ? 'Stripe' : 'Telegram bot',
      set_paid: false,
      status: 'pending',
      billing: address,
      shipping: {
        first_name: address.first_name,
        last_name: address.last_name,
        address_1: address.address_1,
        city: address.city,
        postcode: address.postcode,
        country: address.country,
      },
      line_items: lineItems,
    }),
  });
}

export async function confirmOrder(orderId: number): Promise<WooOrder> {
  if (isDemoMode()) {
    return confirmDemoOrder(orderId);
  }

  return wcFetch<WooOrder>(`/orders/${orderId}`, {
    method: 'PUT',
    body: JSON.stringify({ status: 'on-hold' }),
  });
}

export async function cancelOrder(orderId: number): Promise<WooOrder> {
  if (isDemoMode()) {
    return cancelDemoOrder(orderId);
  }

  return wcFetch<WooOrder>(`/orders/${orderId}`, {
    method: 'PUT',
    body: JSON.stringify({ status: 'cancelled' }),
  });
}

export async function markOrderPaid(orderId: number, transactionId: string): Promise<WooOrder> {
  if (isDemoMode()) {
    return markDemoOrderPaid(orderId, transactionId);
  }

  return wcFetch<WooOrder>(`/orders/${orderId}`, {
    method: 'PUT',
    body: JSON.stringify({
      set_paid: true,
      status: 'processing',
      transaction_id: transactionId,
    }),
  });
}

export function getOrderPayUrl(order: WooOrder): string {
  if (isDemoMode()) {
    return getDemoOrderPayUrl(order);
  }

  const { storeUrl } = getConfig();
  return `${storeUrl}/checkout/order-pay/${order.id}/?pay_for_order=true&key=${order.order_key}`;
}

export function getDemoAddress(): WooAddress {
  return {
    email: process.env.DEMO_CUSTOMER_EMAIL ?? 'demo@example.com',
    first_name: process.env.DEMO_CUSTOMER_FIRST_NAME ?? 'Demo',
    last_name: process.env.DEMO_CUSTOMER_LAST_NAME ?? 'Buyer',
    address_1: process.env.DEMO_CUSTOMER_ADDRESS_1 ?? 'Workshop Lane 12',
    city: process.env.DEMO_CUSTOMER_CITY ?? 'Amsterdam',
    postcode: process.env.DEMO_CUSTOMER_POSTCODE ?? '1012AB',
    country: process.env.DEMO_CUSTOMER_COUNTRY ?? 'NL',
  };
}

export function formatOrderSummary(
  order: WooOrder,
  address: WooAddress,
  matchedAccount = false,
): string {
  const lines = order.line_items.map(
    (item) => `• ${item.quantity}x ${item.name} — €${item.total}`,
  );

  const shipTo = [address.address_1, address.city].filter(Boolean).join(', ');

  return [
    'Order summary',
    '',
    ...lines,
    '',
    `Total: €${order.total}`,
    matchedAccount
      ? `Shipping to: ${shipTo} (your account)`
      : `Shipping to: ${shipTo}`,
  ].join('\n');
}
