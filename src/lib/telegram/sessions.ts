import type { MatchedProduct } from '@/lib/order-parser';
import type { WooAddress, WooOrderLineItem } from '@/lib/woocommerce/types';

export type PendingOrder = {
  lineItems: WooOrderLineItem[];
  matchedProducts: MatchedProduct[];
  unmatched: string[];
  originalText: string;
};

export type ChatMessage = {
  role: 'user' | 'assistant';
  content: string;
};

export type CheckoutPhase =
  | 'choose_account'
  | 'account_phone'
  | 'account_postcode'
  | 'guest_name'
  | 'guest_address'
  | 'guest_city'
  | 'guest_postcode'
  | 'guest_email'
  | 'guest_phone';

type ChatSession = {
  phone?: string;
  pendingOrder?: PendingOrder;
  checkoutPhase?: CheckoutPhase;
  guestBilling?: Partial<WooAddress>;
  accountVerificationPhone?: string;
  messages?: ChatMessage[];
};

const sessionState = globalThis as typeof globalThis & {
  __telegramSessions?: Map<number, ChatSession>;
};

function sessions(): Map<number, ChatSession> {
  if (!sessionState.__telegramSessions) {
    sessionState.__telegramSessions = new Map();
  }
  return sessionState.__telegramSessions;
}

function getSession(chatId: number): ChatSession {
  const map = sessions();
  const existing = map.get(chatId);
  if (existing) return existing;

  const created: ChatSession = {};
  map.set(chatId, created);
  return created;
}

export function getChatPhone(chatId: number): string | undefined {
  return getSession(chatId).phone;
}

export function setChatPhone(chatId: number, phone: string): void {
  getSession(chatId).phone = phone;
}

export function getCheckoutPhase(chatId: number): CheckoutPhase | undefined {
  return getSession(chatId).checkoutPhase;
}

export function setCheckoutPhase(chatId: number, phase: CheckoutPhase): void {
  getSession(chatId).checkoutPhase = phase;
}

export function isInCheckoutFlow(chatId: number): boolean {
  return getCheckoutPhase(chatId) !== undefined;
}

export function getGuestBilling(chatId: number): Partial<WooAddress> {
  return getSession(chatId).guestBilling ?? {};
}

export function setGuestBilling(chatId: number, billing: Partial<WooAddress>): void {
  getSession(chatId).guestBilling = billing;
}

export function updateGuestBilling(chatId: number, patch: Partial<WooAddress>): void {
  const session = getSession(chatId);
  session.guestBilling = { ...session.guestBilling, ...patch };
}

export function getAccountVerificationPhone(chatId: number): string | undefined {
  return getSession(chatId).accountVerificationPhone;
}

export function setAccountVerificationPhone(chatId: number, phone: string): void {
  getSession(chatId).accountVerificationPhone = phone;
}

export function clearCheckoutFlow(chatId: number): void {
  const session = getSession(chatId);
  delete session.checkoutPhase;
  delete session.guestBilling;
  delete session.accountVerificationPhone;
}

export function setPendingOrder(chatId: number, pendingOrder: PendingOrder): void {
  getSession(chatId).pendingOrder = pendingOrder;
}

export function getPendingOrder(chatId: number): PendingOrder | undefined {
  return getSession(chatId).pendingOrder;
}

export function takePendingOrder(chatId: number): PendingOrder | undefined {
  const session = getSession(chatId);
  const pending = session.pendingOrder;
  delete session.pendingOrder;
  clearCheckoutFlow(chatId);
  return pending;
}

export function clearPendingOrder(chatId: number): void {
  const session = getSession(chatId);
  delete session.pendingOrder;
  clearCheckoutFlow(chatId);
}

export function appendChatMessage(
  chatId: number,
  role: ChatMessage['role'],
  content: string,
): void {
  const session = getSession(chatId);
  if (!session.messages) session.messages = [];
  session.messages.push({ role, content });
  if (session.messages.length > 12) {
    session.messages = session.messages.slice(-12);
  }
}

export function getChatHistory(chatId: number): ChatMessage[] {
  return getSession(chatId).messages ?? [];
}

/** @deprecated Use isInCheckoutFlow */
export function isAwaitingPhone(chatId: number): boolean {
  const phase = getCheckoutPhase(chatId);
  return phase === 'account_phone' || phase === 'guest_phone';
}

/** @deprecated Use setCheckoutPhase */
export function setAwaitingPhone(chatId: number, awaiting: boolean): void {
  if (awaiting) {
    setCheckoutPhase(chatId, 'account_phone');
  } else {
    clearCheckoutFlow(chatId);
  }
}
