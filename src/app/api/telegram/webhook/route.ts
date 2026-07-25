import { NextRequest, NextResponse } from 'next/server';
import { looksLikePhone } from '@/lib/phone';
import {
  HELP_TEXT,
  formatPendingOrderPreview,
  handleUserMessage,
} from '@/lib/order-parser';
import type { MatchedProduct } from '@/lib/order-parser';
import type { PendingOrder } from '@/lib/telegram/sessions';
import {
  appendChatMessage,
  clearCheckoutFlow,
  getAccountVerificationPhone,
  getChatHistory,
  getChatPhone,
  getCheckoutPhase,
  getGuestBilling,
  getPendingOrder,
  isInCheckoutFlow,
  clearPendingOrder,
  setAccountVerificationPhone,
  setChatPhone,
  setCheckoutPhase,
  setGuestBilling,
  setPendingOrder,
  takePendingOrder,
  updateGuestBilling,
} from '@/lib/telegram/sessions';
import {
  accountTypeKeyboard,
  answerCallbackQuery,
  confirmCancelKeyboard,
  removeKeyboardMarkup,
  requestContactKeyboard,
  sendMediaGroup,
  sendMessage,
  sendPhoto,
} from '@/lib/telegram/client';
import {
  cancelOrder,
  confirmOrder,
  createPendingOrder,
  formatOrderSummary,
  getProductImageUrl,
  verifyCustomerByPhoneAndPostcode,
} from '@/lib/woocommerce/client';
import { createOrderPaymentLink } from '@/lib/payments';
import type { WooAddress } from '@/lib/woocommerce/types';

type TelegramUpdate = {
  message?: {
    chat: { id: number };
    text?: string;
    contact?: {
      phone_number: string;
      first_name?: string;
      last_name?: string;
    };
  };
  callback_query?: {
    id: string;
    data?: string;
    message?: { chat: { id: number } };
  };
};

function isAuthorized(request: NextRequest): boolean {
  const secret = process.env.TELEGRAM_WEBHOOK_SECRET;
  if (!secret) return true;
  return request.headers.get('x-telegram-bot-api-secret-token') === secret;
}

function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
}

function guestBillingComplete(billing: Partial<WooAddress>): billing is WooAddress {
  return Boolean(
    billing.first_name?.trim() &&
      billing.last_name?.trim() &&
      billing.address_1?.trim() &&
      billing.city?.trim() &&
      billing.postcode?.trim() &&
      billing.country?.trim() &&
      billing.email?.trim() &&
      billing.phone?.trim(),
  );
}

async function sendProductImages(
  chatId: number,
  matchedProducts: MatchedProduct[],
): Promise<void> {
  const withImages = matchedProducts
    .map(({ product, quantity }) => {
      const imageUrl = getProductImageUrl(product);
      if (!imageUrl) return null;

      return {
        type: 'photo' as const,
        media: imageUrl,
        caption: `${quantity}x ${product.name} — €${product.price}`,
      };
    })
    .filter((item): item is NonNullable<typeof item> => item !== null);

  if (withImages.length === 0) return;

  if (withImages.length === 1) {
    await sendPhoto(chatId, withImages[0].media, withImages[0].caption);
    return;
  }

  await sendMediaGroup(chatId, withImages);
}

async function placeOrder(
  chatId: number,
  pending: PendingOrder,
  address: WooAddress,
  customerId?: number,
  matchedAccount = false,
): Promise<void> {
  const order = await createPendingOrder(pending.lineItems, address, customerId);
  let summary = formatOrderSummary(order, address, matchedAccount);

  if (pending.unmatched.length) {
    summary += `\n\nCould not match: ${pending.unmatched.join(', ')}`;
  }

  if (matchedAccount) {
    summary += `\n\nWe found your account — we'll ship to your saved address.`;
  }

  await sendProductImages(chatId, pending.matchedProducts);

  await sendMessage(chatId, summary, {
    reply_markup: confirmCancelKeyboard(order.id),
  });
}

async function askAccountType(chatId: number, pending: PendingOrder): Promise<void> {
  setPendingOrder(chatId, pending);
  setCheckoutPhase(chatId, 'choose_account');

  const preview = formatPendingOrderPreview(pending);
  const prompt = `Happy to take your order (${preview})! Do you have an account with us?`;

  await sendMessage(chatId, prompt, { reply_markup: accountTypeKeyboard() });
  appendChatMessage(chatId, 'assistant', prompt);
}

async function handleAccountChoice(chatId: number, hasAccount: boolean): Promise<void> {
  const pending = getPendingOrder(chatId);
  if (!pending || getCheckoutPhase(chatId) !== 'choose_account') {
    return;
  }

  if (hasAccount) {
    setCheckoutPhase(chatId, 'account_phone');
    const prompt = [
      'Great! To verify your account, could you share your phone number?',
      'Tap the button below or type your number (e.g. +31 6 28672650).',
    ].join('\n');
    await sendMessage(chatId, prompt, { reply_markup: requestContactKeyboard() });
    appendChatMessage(chatId, 'assistant', prompt);
    return;
  }

  setCheckoutPhase(chatId, 'guest_name');
  setGuestBilling(chatId, { country: 'NL' });
  const prompt = 'No problem — I need your billing details.\n\nWhat is your full name? (First Last)';
  await sendMessage(chatId, prompt);
  appendChatMessage(chatId, 'assistant', prompt);
}

async function finishAccountVerification(
  chatId: number,
  phone: string,
  postcode: string,
): Promise<void> {
  const pending = getPendingOrder(chatId);
  if (!pending) {
    clearCheckoutFlow(chatId);
    return;
  }

  const verified = await verifyCustomerByPhoneAndPostcode(phone, postcode);
  if (!verified) {
    const prompt = [
      "We couldn't verify those details — no worries, let's try again.",
      '',
      'Could you share your phone number once more?',
    ].join('\n');
    setCheckoutPhase(chatId, 'account_phone');
    setAccountVerificationPhone(chatId, '');
    await sendMessage(chatId, prompt, { reply_markup: requestContactKeyboard() });
    return;
  }

  setChatPhone(chatId, phone);
  const order = takePendingOrder(chatId);
  if (!order) return;

  await sendMessage(chatId, 'Perfect — putting your order together…', {
    reply_markup: removeKeyboardMarkup(),
  });
  await placeOrder(chatId, order, verified.address, verified.customer.id, true);
}

async function finishGuestCheckout(chatId: number, phone: string): Promise<void> {
  const pending = getPendingOrder(chatId);
  if (!pending) {
    clearCheckoutFlow(chatId);
    return;
  }

  updateGuestBilling(chatId, { phone });
  const billing = getGuestBilling(chatId);

  if (!guestBillingComplete(billing)) {
    await sendMessage(chatId, 'Something went wrong collecting your details. Please start your order again.');
    clearPendingOrder(chatId);
    return;
  }

  setChatPhone(chatId, phone);
  const order = takePendingOrder(chatId);

  if (!order) return;

  await sendMessage(chatId, 'Perfect — putting your order together…', {
    reply_markup: removeKeyboardMarkup(),
  });
  await placeOrder(chatId, order, billing, undefined, false);
}

async function handleAccountPhoneInput(chatId: number, phoneNumber: string): Promise<void> {
  setAccountVerificationPhone(chatId, phoneNumber);
  setCheckoutPhase(chatId, 'account_postcode');

  const prompt =
    "Perfect, thank you! What's your postcode? We just need it to verify your account.";
  await sendMessage(chatId, prompt, { reply_markup: removeKeyboardMarkup() });
  appendChatMessage(chatId, 'assistant', prompt);
}

async function handleCheckoutInput(chatId: number, text: string): Promise<boolean> {
  const phase = getCheckoutPhase(chatId);
  if (!phase || phase === 'choose_account') return false;

  const pending = getPendingOrder(chatId);
  if (!pending) {
    clearCheckoutFlow(chatId);
    return false;
  }

  const normalized = text.trim();

  switch (phase) {
    case 'account_phone':
      if (!looksLikePhone(normalized)) {
        await sendMessage(chatId, 'Could you share your phone number with us? Tap the button below or type it (e.g. +31 6 28672650).', {
          reply_markup: requestContactKeyboard(),
        });
        return true;
      }
      await handleAccountPhoneInput(chatId, normalized);
      return true;

    case 'account_postcode': {
      const phone = getAccountVerificationPhone(chatId);
      if (!phone) {
        setCheckoutPhase(chatId, 'account_phone');
        await sendMessage(chatId, 'Could you share your phone number first? Tap the button below or type it.', {
          reply_markup: requestContactKeyboard(),
        });
        return true;
      }
      await finishAccountVerification(chatId, phone, normalized);
      return true;
    }

    case 'guest_name': {
      const parts = normalized.split(/\s+/);
      if (parts.length < 2) {
        await sendMessage(chatId, 'Please enter your first and last name, e.g. "Jan de Vries".');
        return true;
      }
      updateGuestBilling(chatId, {
        first_name: parts[0],
        last_name: parts.slice(1).join(' '),
      });
      setCheckoutPhase(chatId, 'guest_address');
      await sendMessage(chatId, 'Street address (including house number)?');
      return true;
    }

    case 'guest_address':
      updateGuestBilling(chatId, { address_1: normalized });
      setCheckoutPhase(chatId, 'guest_city');
      await sendMessage(chatId, 'City?');
      return true;

    case 'guest_city':
      updateGuestBilling(chatId, { city: normalized });
      setCheckoutPhase(chatId, 'guest_postcode');
      await sendMessage(chatId, 'Postcode? (e.g. 1012AB)');
      return true;

    case 'guest_postcode':
      updateGuestBilling(chatId, { postcode: normalized });
      setCheckoutPhase(chatId, 'guest_email');
      await sendMessage(chatId, 'Email address?');
      return true;

    case 'guest_email':
      if (!isValidEmail(normalized)) {
        await sendMessage(chatId, 'Please enter a valid email address.');
        return true;
      }
      updateGuestBilling(chatId, { email: normalized });
      setCheckoutPhase(chatId, 'guest_phone');
      await sendMessage(chatId, 'Phone number? Tap the button below or type your number.', {
        reply_markup: requestContactKeyboard(),
      });
      return true;

    case 'guest_phone':
      if (!looksLikePhone(normalized)) {
        await sendMessage(chatId, 'Please enter a valid phone number.', {
          reply_markup: requestContactKeyboard(),
        });
        return true;
      }
      await finishGuestCheckout(chatId, normalized);
      return true;

    default:
      return false;
  }
}

async function handlePhoneInput(chatId: number, phoneNumber: string): Promise<void> {
  const phase = getCheckoutPhase(chatId);

  if (phase === 'account_phone') {
    await handleAccountPhoneInput(chatId, phoneNumber);
    return;
  }

  if (phase === 'guest_phone') {
    await finishGuestCheckout(chatId, phoneNumber);
    return;
  }

  setChatPhone(chatId, phoneNumber);
  await sendMessage(chatId, 'Phone saved. Send what you want to order and I will pick it up from there.', {
    reply_markup: removeKeyboardMarkup(),
  });
}

async function handleParsedOrder(chatId: number, pending: PendingOrder): Promise<void> {
  await askAccountType(chatId, pending);
}

async function handleTextMessage(chatId: number, text: string): Promise<void> {
  const normalized = text.trim();
  const phone = getChatPhone(chatId);

  if (normalized === '/start' || normalized === '/help') {
    await sendMessage(chatId, HELP_TEXT);
    appendChatMessage(chatId, 'assistant', HELP_TEXT);
    return;
  }

  if (getCheckoutPhase(chatId) === 'choose_account') {
    const pending = getPendingOrder(chatId);
    const preview = pending ? formatPendingOrderPreview(pending) : 'your items';
    const reminder = `Happy to take your order (${preview})! Do you have an account with us?`;
    await sendMessage(chatId, reminder, { reply_markup: accountTypeKeyboard() });
    return;
  }

  if (isInCheckoutFlow(chatId)) {
    if (looksLikePhone(normalized)) {
      await handlePhoneInput(chatId, normalized);
      return;
    }

    const handled = await handleCheckoutInput(chatId, normalized);
    if (handled) return;
  }

  appendChatMessage(chatId, 'user', normalized);
  const history = getChatHistory(chatId);

  const result = await handleUserMessage(normalized, {
    history: history.slice(0, -1),
    hasPhone: Boolean(phone),
    awaitingPhone: isInCheckoutFlow(chatId),
  });

  if (result.kind === 'reply') {
    await sendMessage(chatId, result.text);
    appendChatMessage(chatId, 'assistant', result.text);
    return;
  }

  const pending: PendingOrder = { ...result.order, originalText: normalized };

  if (pending.lineItems.length === 0) {
    const reply =
      result.order.feedback ?? 'Tell me what to order, e.g. "5x sandpaper and wood glue".';
    await sendMessage(chatId, reply);
    appendChatMessage(chatId, 'assistant', reply);
    return;
  }

  if (result.order.feedback) {
    await sendMessage(chatId, result.order.feedback);
    appendChatMessage(chatId, 'assistant', result.order.feedback);
  }

  await handleParsedOrder(chatId, pending);
}

async function handleContactMessage(
  chatId: number,
  phoneNumber: string,
): Promise<void> {
  await handlePhoneInput(chatId, phoneNumber);
}

async function handleCallback(
  callbackQueryId: string,
  chatId: number,
  data: string,
): Promise<void> {
  if (data.startsWith('account:')) {
    const choice = data.split(':')[1];
    await answerCallbackQuery(callbackQueryId);
    await handleAccountChoice(chatId, choice === 'yes');
    return;
  }

  const [action, rawOrderId] = data.split(':');
  const orderId = Number(rawOrderId);

  if (!orderId || (action !== 'confirm' && action !== 'cancel')) {
    await answerCallbackQuery(callbackQueryId, 'Unknown action.');
    return;
  }

  if (action === 'cancel') {
    await cancelOrder(orderId);
    await answerCallbackQuery(callbackQueryId, 'Order cancelled.');
    await sendMessage(chatId, `Order #${orderId} cancelled.`);
    return;
  }

  const order = await confirmOrder(orderId);
  const payUrl = await createOrderPaymentLink(order);

  await answerCallbackQuery(callbackQueryId, 'Order placed.');
  await sendMessage(
    chatId,
    [
      `Thank you for order #${order.id}, the total is €${order.total}.`,
      '',
      'Here is your iDEAL/Wero payment link:',
      payUrl,
      '',
      'We are glad you chose us — can we do something more for you?',
    ].join('\n'),
  );
}

export async function POST(request: NextRequest) {
  if (!isAuthorized(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  let update: TelegramUpdate;

  try {
    update = (await request.json()) as TelegramUpdate;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  try {
    if (update.message?.contact?.phone_number && update.message.chat?.id) {
      await handleContactMessage(
        update.message.chat.id,
        update.message.contact.phone_number,
      );
    } else if (update.message?.text && update.message.chat?.id) {
      await handleTextMessage(update.message.chat.id, update.message.text);
    }

    if (update.callback_query?.data && update.callback_query.message?.chat?.id) {
      await handleCallback(
        update.callback_query.id,
        update.callback_query.message.chat.id,
        update.callback_query.data,
      );
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Something went wrong.';
    const chatId =
      update.message?.chat.id ?? update.callback_query?.message?.chat.id;

    if (chatId) {
      await sendMessage(chatId, `Error: ${message}`);
    }

    console.error('[telegram webhook]', error);
  }

  return NextResponse.json({ ok: true });
}
