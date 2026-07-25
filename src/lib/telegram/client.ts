const TELEGRAM_API = 'https://api.telegram.org';

function getBotToken(): string {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) {
    throw new Error('Missing TELEGRAM_BOT_TOKEN.');
  }
  return token;
}

async function telegramFetch<T>(method: string, body: Record<string, unknown>): Promise<T> {
  const token = getBotToken();
  const response = await fetch(`${TELEGRAM_API}/bot${token}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

  const data = (await response.json()) as { ok: boolean; description?: string; result?: T };

  if (!data.ok) {
    throw new Error(`Telegram ${method} failed: ${data.description ?? 'unknown error'}`);
  }

  return data.result as T;
}

export async function sendMessage(
  chatId: number,
  text: string,
  extra?: Record<string, unknown>,
): Promise<void> {
  await telegramFetch('sendMessage', {
    chat_id: chatId,
    text,
    parse_mode: 'HTML',
    ...extra,
  });
}

export async function sendPhoto(
  chatId: number,
  photo: string,
  caption?: string,
  extra?: Record<string, unknown>,
): Promise<void> {
  await telegramFetch('sendPhoto', {
    chat_id: chatId,
    photo,
    caption,
    parse_mode: 'HTML',
    ...extra,
  });
}

export async function sendMediaGroup(
  chatId: number,
  media: { type: 'photo'; media: string; caption?: string }[],
): Promise<void> {
  await telegramFetch('sendMediaGroup', {
    chat_id: chatId,
    media,
  });
}

export async function answerCallbackQuery(callbackQueryId: string, text?: string): Promise<void> {
  await telegramFetch('answerCallbackQuery', {
    callback_query_id: callbackQueryId,
    text,
  });
}

export async function setWebhook(url: string, secretToken?: string): Promise<void> {
  await telegramFetch('setWebhook', {
    url,
    secret_token: secretToken,
    allowed_updates: ['message', 'callback_query'],
  });
}

export async function deleteWebhook(): Promise<void> {
  await telegramFetch('deleteWebhook', {});
}

export function confirmCancelKeyboard(orderId: number) {
  return {
    inline_keyboard: [
      [
        { text: 'Confirm order', callback_data: `confirm:${orderId}` },
        { text: 'Cancel', callback_data: `cancel:${orderId}` },
      ],
    ],
  };
}

export function accountTypeKeyboard() {
  return {
    inline_keyboard: [
      [
        { text: 'I have an account', callback_data: 'account:yes' },
        { text: 'No account', callback_data: 'account:no' },
      ],
    ],
  };
}

export function requestContactKeyboard() {
  return {
    keyboard: [[{ text: 'Share phone number', request_contact: true }]],
    resize_keyboard: true,
    one_time_keyboard: true,
  };
}

export function removeKeyboardMarkup() {
  return { remove_keyboard: true };
}
