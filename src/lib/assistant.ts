import type { WooProduct } from '@/lib/woocommerce/types';

export type ChatMessage = {
  role: 'user' | 'assistant';
  content: string;
};

export type AssistantIntent = 'order' | 'product_question' | 'help' | 'chat';

export type AssistantLineItem = {
  query: string;
  quantity: number;
};

export type AssistantTurn = {
  intent: AssistantIntent;
  items: AssistantLineItem[];
  searchQueries: string[];
  reply?: string;
};

export type MatchedProductSummary = {
  product: WooProduct;
  quantity: number;
};

type DeepSeekResponse = {
  choices: { message: { content: string } }[];
};

export function isAssistantEnabled(): boolean {
  return Boolean(process.env.DEEPSEEK_API_KEY?.trim());
}

function getDeepSeekModel(): string {
  return process.env.DEEPSEEK_MODEL?.trim() || 'deepseek-v4-flash';
}

async function deepSeekJson<T>(system: string, messages: ChatMessage[]): Promise<T> {
  const response = await fetch('https://api.deepseek.com/v1/chat/completions', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${process.env.DEEPSEEK_API_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: getDeepSeekModel(),
      temperature: 0.3,
      response_format: { type: 'json_object' },
      messages: [{ role: 'system', content: system }, ...messages],
    }),
  });

  if (!response.ok) {
    const detail = await response.text();
    throw new Error(`DeepSeek ${response.status}: ${detail.slice(0, 200)}`);
  }

  const data = (await response.json()) as DeepSeekResponse;
  return JSON.parse(data.choices[0].message.content) as T;
}

export async function interpretMessage(
  text: string,
  history: ChatMessage[],
  context: { hasPhone: boolean; awaitingPhone: boolean },
): Promise<AssistantTurn> {
  const system = [
    'You are a friendly B2B checkout assistant for a WooCommerce store (workshop / hardware supplies).',
    'Understand Dutch and English.',
    'Return JSON only:',
    '{"intent":"order"|"product_question"|"help"|"chat","items":[{"query":"store search phrase","quantity":1}],"search_queries":["short store search phrase"],"reply":"optional short reply for non-order intents"}',
    'Rules:',
    '- intent=order when the user wants to buy or add products.',
    '- intent=product_question when asking about availability, price, comparisons, or advice (e.g. "80 vs 120 sandpaper").',
    '- intent=help when asking how ordering works.',
    '- intent=chat for greetings or small talk.',
    '- items: only for order intent; extract product search phrases and quantities.',
    '- search_queries: required for product_question — 1-4 short WooCommerce search phrases (e.g. ["sandpaper","80 sandpaper","120 sandpaper"]), not the full sentence.',
    '- reply: optional for product_question; required for help and chat.',
    context.hasPhone
      ? '- The user already shared their phone number.'
      : '- The user has not shared a phone number yet.',
    context.awaitingPhone
      ? '- There is a pending order waiting for their phone number.'
      : '',
  ]
    .filter(Boolean)
    .join('\n');

  const messages: ChatMessage[] = [
    ...history.slice(-8),
    { role: 'user', content: text },
  ];

  const parsed = await deepSeekJson<{
    intent?: AssistantIntent;
    items?: AssistantLineItem[];
    search_queries?: string[];
    reply?: string;
  }>(system, messages);

  const searchQueries = (parsed.search_queries ?? [])
    .map((query) => query.trim())
    .filter(Boolean);

  return {
    intent: parsed.intent ?? 'order',
    items: (parsed.items ?? []).filter(
      (item) => item.query?.trim() && Number.isFinite(item.quantity) && item.quantity > 0,
    ),
    searchQueries: searchQueries.length ? searchQueries : fallbackSearchQueries(text),
    reply: parsed.reply?.trim() || undefined,
  };
}

export function fallbackSearchQueries(text: string): string[] {
  const queries = new Set<string>();
  const lower = text.toLowerCase();

  const productHints = [
    'sandpaper',
    'schuurpapier',
    'glue',
    'lijm',
    'clamp',
    'filler',
    'wood',
  ];

  for (const hint of productHints) {
    if (lower.includes(hint)) queries.add(hint);
  }

  const gritNumbers = lower.match(/\b(40|60|80|100|120|150|180|220|240|320)\b/g);
  if (gritNumbers?.length) {
    for (const grit of gritNumbers) {
      queries.add(`${grit} sandpaper`);
      queries.add(`${grit} schuurpapier`);
    }
    if (!queries.has('sandpaper') && !queries.has('schuurpapier')) {
      queries.add('sandpaper');
    }
  }

  if (queries.size === 0) {
    const words = lower
      .replace(/[^a-z0-9\s-]/g, ' ')
      .split(/\s+/)
      .filter(
        (word) =>
          word.length > 2 &&
          !['should', 'would', 'could', 'what', 'which', 'have', 'does', 'the', 'and', 'for', 'you', 'buy', 'get'].includes(
            word,
          ),
      );

    if (words.length) {
      queries.add(words.slice(0, 3).join(' '));
    }
  }

  return [...queries].slice(0, 4);
}

export async function pickBestProduct(
  userMessage: string,
  query: string,
  candidates: WooProduct[],
): Promise<WooProduct | null> {
  if (candidates.length === 0) return null;
  if (candidates.length === 1) return candidates[0];

  if (!isAssistantEnabled()) {
    return candidates[0];
  }

  const catalog = candidates.map((product, index) => ({
    index,
    name: product.name,
    sku: product.sku,
    price: product.price,
    in_stock: product.stock_status === 'instock',
  }));

  const result = await deepSeekJson<{ match_index: number | null }>(
    [
      'Pick the best catalog match for the customer request.',
      'Return JSON: {"match_index": number|null}.',
      'Use null if none fit well.',
    ].join('\n'),
    [
      { role: 'user', content: `Customer message: ${userMessage}` },
      { role: 'user', content: `Search phrase: ${query}` },
      { role: 'user', content: `Candidates: ${JSON.stringify(catalog)}` },
    ],
  ).catch(() => ({ match_index: 0 as number | null }));

  if (result.match_index === null || result.match_index === undefined) {
    return null;
  }

  return candidates[result.match_index] ?? null;
}

export async function generateOrderFeedback(params: {
  userMessage: string;
  matchedProducts: MatchedProductSummary[];
  unmatched: string[];
  suggestions: Record<string, WooProduct[]>;
  hasPhone: boolean;
}): Promise<string> {
  if (!isAssistantEnabled()) {
    return buildTemplateOrderFeedback(params);
  }

  const matched = params.matchedProducts.map(({ product, quantity }) => ({
    quantity,
    name: product.name,
    price: product.price,
    in_stock: product.stock_status === 'instock',
  }));

  const suggestions = Object.fromEntries(
    Object.entries(params.suggestions).map(([query, products]) => [
      query,
      products.map((product) => ({
        name: product.name,
        price: product.price,
        in_stock: product.stock_status === 'instock',
      })),
    ]),
  );

  const result = await deepSeekJson<{ reply: string }>(
    [
      'Write a concise, friendly Telegram message about the order lookup result.',
      'Return JSON: {"reply":"..."}.',
      'Mention matched products with quantities and prices.',
      'For unmatched items, suggest closest alternatives if provided.',
      'If nothing matched, encourage the user to rephrase or pick from suggestions.',
      params.hasPhone
        ? 'The user already shared their phone — do not ask for it again.'
        : 'If there are matched products, mention you will ask for their phone next to load shipping details.',
      'Keep it under 120 words. No markdown.',
    ].join('\n'),
    [
      {
        role: 'user',
        content: JSON.stringify({
          user_message: params.userMessage,
          matched,
          unmatched: params.unmatched,
          suggestions,
        }),
      },
    ],
  ).catch(() => null);

  return result?.reply?.trim() || buildTemplateOrderFeedback(params);
}

export async function generateProductAnswer(params: {
  userMessage: string;
  products: WooProduct[];
}): Promise<string> {
  if (!isAssistantEnabled()) {
    if (params.products.length === 0) {
      return 'I could not find matching products. Try a shorter name or SKU.';
    }

    const lines = params.products.map(
      (product) =>
        `• ${product.name} — €${product.price}${product.stock_status === 'instock' ? '' : ' (out of stock)'}`,
    );

    return ['Here is what I found:', '', ...lines].join('\n');
  }

  const catalog = params.products.map((product) => ({
    name: product.name,
    sku: product.sku,
    price: product.price,
    in_stock: product.stock_status === 'instock',
  }));

  const result = await deepSeekJson<{ reply: string }>(
    [
      'Answer the customer product question helpfully for a workshop / hardware store.',
      'Return JSON: {"reply":"..."}.',
      'Use the catalog for prices, stock, and what the store actually sells.',
      'For comparison or advice questions (e.g. 80 vs 120 grit sandpaper), explain practical differences:',
      '- lower grit (e.g. 80) = coarser, faster material removal, rougher finish',
      '- higher grit (e.g. 120) = finer, smoother finish, less aggressive',
      'Recommend based on their use case when implied (rough prep vs finishing).',
      'Mention specific products and prices from the catalog when available.',
      'If the catalog is empty, still give brief useful advice and suggest what to ask for.',
      'No markdown. Under 120 words.',
    ].join('\n'),
    [
      { role: 'user', content: params.userMessage },
      { role: 'user', content: `Catalog: ${JSON.stringify(catalog)}` },
    ],
  ).catch(() => null);

  return result?.reply?.trim() || 'I could not find matching products in the store.';
}

function buildTemplateOrderFeedback(params: {
  matchedProducts: MatchedProductSummary[];
  unmatched: string[];
  suggestions: Record<string, WooProduct[]>;
  hasPhone: boolean;
}): string {
  const lines: string[] = [];

  if (params.matchedProducts.length) {
    lines.push('I found:');
    for (const { product, quantity } of params.matchedProducts) {
      lines.push(`• ${quantity}x ${product.name} — €${product.price}`);
    }
  }

  if (params.unmatched.length) {
    lines.push('');
    lines.push(`Could not match: ${params.unmatched.join(', ')}.`);

    for (const query of params.unmatched) {
      const options = params.suggestions[query];
      if (!options?.length) continue;
      lines.push(`Did you mean: ${options.map((p) => p.name).join(', ')}?`);
    }
  }

  if (!params.matchedProducts.length) {
    return lines.join('\n') || 'Tell me what to order, e.g. "5x sandpaper and wood glue".';
  }

  if (!params.hasPhone) {
    lines.push('');
    lines.push('Share your phone number next so I can load your shipping address.');
  }

  return lines.join('\n');
}
