import {
  generateOrderFeedback,
  generateProductAnswer,
  interpretMessage,
  isAssistantEnabled,
  pickBestProduct,
} from '@/lib/assistant';
import { searchProducts } from '@/lib/woocommerce/client';
import type { WooOrderLineItem, WooProduct } from '@/lib/woocommerce/types';

export type MatchedProduct = {
  product: WooProduct;
  quantity: number;
};

export type ParsedLineItem = {
  query: string;
  quantity: number;
};

export type ParsedOrder = {
  lineItems: WooOrderLineItem[];
  matchedProducts: MatchedProduct[];
  unmatched: string[];
  suggestions: Record<string, WooProduct[]>;
  feedback?: string;
};

export type UserMessageResult =
  | { kind: 'reply'; text: string }
  | { kind: 'order'; order: ParsedOrder };

const QUANTITY_PREFIX = /^(\d+)\s*x?\s+(.+)$/i;

export function parseLineItemsFromText(text: string): ParsedLineItem[] {
  const chunks = text
    .split(/[,+\n]| and /i)
    .map((part) => part.trim())
    .filter(Boolean);

  return chunks.flatMap((chunk) => {
    const leadingMatch = chunk.match(QUANTITY_PREFIX);
    if (leadingMatch) {
      return [{ quantity: Number(leadingMatch[1]), query: leadingMatch[2].trim() }];
    }

    const trailingMatch = chunk.match(/(\d+)\s*x?\s+(.+)$/i);
    if (trailingMatch) {
      return [{ quantity: Number(trailingMatch[1]), query: trailingMatch[2].trim() }];
    }

    return [{ quantity: 1, query: chunk }];
  });
}

export async function searchProductsForQueries(
  queries: string[],
  limitPerQuery = 5,
): Promise<WooProduct[]> {
  const byId = new Map<number, WooProduct>();

  for (const query of queries) {
    const products = await searchProducts(query, limitPerQuery);
    for (const product of products) {
      byId.set(product.id, product);
    }
  }

  return [...byId.values()];
}

export async function resolveLineItems(
  parsed: ParsedLineItem[],
  userMessage = '',
): Promise<{
  lineItems: WooOrderLineItem[];
  matchedProducts: MatchedProduct[];
  unmatched: string[];
  suggestions: Record<string, WooProduct[]>;
}> {
  const lineItems: WooOrderLineItem[] = [];
  const matchedProducts: MatchedProduct[] = [];
  const unmatched: string[] = [];
  const suggestions: Record<string, WooProduct[]> = {};

  for (const item of parsed) {
    const candidates = await searchProducts(item.query, 5);
    const product = await pickBestProduct(userMessage, item.query, candidates);

    if (!product) {
      unmatched.push(item.query);
      if (candidates.length) {
        suggestions[item.query] = candidates.slice(0, 3);
      }
      continue;
    }

    lineItems.push({
      product_id: product.id,
      quantity: item.quantity,
    });
    matchedProducts.push({ product, quantity: item.quantity });
  }

  return { lineItems, matchedProducts, unmatched, suggestions };
}

export async function handleUserMessage(
  text: string,
  options: {
    history?: { role: 'user' | 'assistant'; content: string }[];
    hasPhone?: boolean;
    awaitingPhone?: boolean;
  } = {},
): Promise<UserMessageResult> {
  const history = options.history ?? [];
  const hasPhone = options.hasPhone ?? false;
  const awaitingPhone = options.awaitingPhone ?? false;

  if (isAssistantEnabled()) {
    try {
      const turn = await interpretMessage(text, history, { hasPhone, awaitingPhone });

      if (turn.intent === 'help') {
        return { kind: 'reply', text: turn.reply ?? HELP_TEXT };
      }

      if (turn.intent === 'chat') {
        return {
          kind: 'reply',
          text: turn.reply ?? 'Hi! Tell me what you would like to order.',
        };
      }

      if (turn.intent === 'product_question') {
        const products = await searchProductsForQueries(turn.searchQueries);
        const reply = await generateProductAnswer({ userMessage: text, products });
        return { kind: 'reply', text: reply };
      }

      const items = turn.items.length ? turn.items : parseLineItemsFromText(text);
      const order = await buildParsedOrder(text, items, hasPhone);
      return { kind: 'order', order };
    } catch {
      // Fall back to keyword search if the LLM call fails.
    }
  }

  const parsed = parseLineItemsFromText(text);
  if (parsed.length === 0) {
    return {
      kind: 'reply',
      text: 'Tell me what to order, e.g. "5x sandpaper and wood glue".',
    };
  }

  const order = await buildParsedOrder(text, parsed, hasPhone);
  if (order.lineItems.length === 0) {
    return { kind: 'reply', text: order.feedback ?? 'I could not find those products in the store.' };
  }

  return { kind: 'order', order };
}

async function buildParsedOrder(
  text: string,
  items: ParsedLineItem[],
  hasPhone: boolean,
): Promise<ParsedOrder> {
  const resolved = await resolveLineItems(items, text);
  const feedback = await generateOrderFeedback({
    userMessage: text,
    matchedProducts: resolved.matchedProducts,
    unmatched: resolved.unmatched,
    suggestions: resolved.suggestions,
    hasPhone,
  });

  return { ...resolved, feedback };
}

/** @deprecated Use handleUserMessage */
export async function parseOrderMessage(
  text: string,
  options: {
    history?: { role: 'user' | 'assistant'; content: string }[];
    hasPhone?: boolean;
    awaitingPhone?: boolean;
  } = {},
): Promise<ParsedOrder> {
  const result = await handleUserMessage(text, options);
  if (result.kind === 'reply') {
    return {
      lineItems: [],
      matchedProducts: [],
      unmatched: [],
      suggestions: {},
      feedback: result.text,
    };
  }

  return result.order;
}

export function formatPendingOrderPreview(pending: {
  matchedProducts: MatchedProduct[];
}): string {
  return pending.matchedProducts
    .map(({ product, quantity }) => `${quantity}x ${product.name}`)
    .join(', ');
}

export const HELP_TEXT = [
  'Send what you need in plain language, for example:',
  '',
  '5x 120-grit sandpaper and Titebond III',
  '',
  'You can also ask things like "do you have wood glue?" or "what sandpaper do you sell?"',
  '',
  'I will find products and ask if you have an account with us.',
  'With an account: verify with phone + postcode. Without: enter billing details.',
  'After confirm you get a payment link. WooCommerce sends the invoice by email.',
].join('\n');
