import { getOffers, getOfferCodes, getActivationCodes, getLicenses, saveOffers, saveOfferCodes, saveActivationCodes, saveLicenses, nowIso, uid, tokenHex, tokenUrlSafe } from './db.js';
import { config, isAdmin } from './config.js';

export const SUPPORTED_LANGUAGES = new Set(['eng', 'ru', 'iran', 'chin']);
export const RECIPIENT = '@AquaNFT_Manager';

export function parseOffer(query, { requireLanguage = false } = {}) {
  const parts = (query || '').trim().split(/\s+/).filter(Boolean);
  if (requireLanguage && parts.length !== 3) return null;
  if (!requireLanguage && (parts.length < 2 || parts.length > 3)) return null;

  const [url, rawPrice] = parts;
  const language = (parts[2] || 'ru').toLowerCase();
  if (!SUPPORTED_LANGUAGES.has(language)) return null;
  if (!/^\d+$/.test(rawPrice)) return null;
  const price = Number(rawPrice);
  if (!Number.isInteger(price) || price < 1 || price > 1_000_000) return null;

  let parsed;
  try { parsed = new URL(url); } catch { return null; }
  const host = parsed.hostname.toLowerCase();
  const pathParts = parsed.pathname.split('/').filter(Boolean);
  if (parsed.protocol !== 'https:' || (host !== 't.me' && host !== 'www.t.me')) return null;
  if (pathParts[0] !== 'nft' || pathParts.length < 2) return null;
  return { url, price, language };
}

const OFFER_TRANSLATIONS = {
  eng: {
    sender: 'User',
    offer: (price) => `offers You ${price} stars for the gift - `,
    expires: 'This offer expires in 24h.',
    accept: 'Accept',
    decline: 'Decline',
  },
  ru: {
    sender: 'Пользователь',
    offer: (price) => `предлагает Вам ${price} stars за подарок - `,
    expires: 'Предложение действует еще 24ч.',
    accept: 'Принять',
    decline: 'Отклонить',
  },
  iran: {
    sender: 'کاربر',
    offer: (price) => `به شما در ازای این هدیه ${price} stars پیشنهاد می‌دهد - `,
    expires: 'این پیشنهاد تا ۲۴ ساعت دیگر معتبر است.',
    accept: 'پذیرفتن',
    decline: 'رد کردن',
  },
  chin: {
    sender: '用户',
    offer: (price) => `向您出价 ${price} stars 购买礼物 - `,
    expires: '此报价将在 24 小时后失效。',
    accept: '接受',
    decline: '拒绝',
  },
};

function escapeHtml(str = '') {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function nftDisplayName(url) {
  try {
    const p = new URL(url).pathname.replace(/\/+$/, '');
    const slug = decodeURIComponent(p.split('/').pop() || '');
    const idx = slug.lastIndexOf('-');
    if (idx > 0) {
      const name = slug.slice(0, idx);
      const tokenId = slug.slice(idx + 1);
      if (/^\d+$/.test(tokenId)) return name;
    }
    return slug;
  } catch {
    return url;
  }
}

export function localizedOfferText(url, price, senderUsername, language) {
  const t = OFFER_TRANSLATIONS[language] || OFFER_TRANSLATIONS.ru;
  const sender = senderUsername ? `@${senderUsername}` : t.sender;
  return `<b>${escapeHtml(sender)}\n${escapeHtml(t.offer(price))}<a href="${escapeHtml(url)}">${escapeHtml(nftDisplayName(url))}</a>\n\n${escapeHtml(t.expires)}</b>`;
}

export function offerKeyboard(offerId, language = 'ru') {
  const t = OFFER_TRANSLATIONS[language] || OFFER_TRANSLATIONS.ru;
  return { inline_keyboard: [[
    { text: t.decline, callback_data: `decline:${offerId}` },
    { text: t.accept, callback_data: `accept:${offerId}` },
  ]] };
}

export function businessOfferKeyboard(offerId, language = 'ru') {
  const t = OFFER_TRANSLATIONS[language] || OFFER_TRANSLATIONS.ru;
  return { inline_keyboard: [[
    { text: t.decline, callback_data: `bdecline:${offerId}` },
    { text: t.accept, callback_data: `baccept:${offerId}` },
  ]] };
}

export function giftTransferUrl(sellerUsername) {
  const username = String(sellerUsername || '').trim().replace(/^@/, '');
  if (!/^[A-Za-z0-9_]{5,32}$/.test(username)) return null;
  return `tg://send_gift?to=${username}`;
}

export async function hasAccess(userId) {
  if (isAdmin(userId)) return true;
  const licenses = await getLicenses();
  const row = licenses[String(userId)];
  return !!row && row.status === 'active';
}

export async function activateCode(userId, codeRaw) {
  const code = String(codeRaw || '').trim().toUpperCase();
  const now = nowIso();
  const codes = await getActivationCodes();
  const row = codes[code];
  if (!row || row.used_by) return { ok: false, reason: 'not_found' };
  if (row.used_by) return { ok: false, reason: 'used' };
  row.used_by = Number(userId);
  row.used_at = now;
  const licenses = await getLicenses();
  licenses[String(userId)] = {
    telegram_id: Number(userId),
    activation_code: code,
    activated_at: now,
    status: 'active',
    source: 'code',
  };
  await saveActivationCodes(codes);
  await saveLicenses(licenses);
  return { ok: true };
}

export async function genManualCode() {
  const codes = await getActivationCodes();
  let code;
  do { code = tokenHex(5); } while (codes[code]);
  codes[code] = { code, created_at: nowIso(), used_by: null, used_at: null };
  await saveActivationCodes(codes);
  return code;
}

export async function createOffer({ sellerId, sellerUsername, giftUrl, price, language }) {
  const offers = await getOffers();
  const offerCodes = await getOfferCodes();
  const offerId = uid(12);
  let code;
  do { code = tokenUrlSafe(6).replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 8) || tokenHex(4); } while (offerCodes[code]);
  const expires = new Date(Date.now() + 30 * 60 * 1000).toISOString();
  offers[offerId] = {
    id: offerId,
    seller_id: Number(sellerId),
    seller_username: sellerUsername || null,
    gift_url: giftUrl,
    price: Number(price),
    language,
    status: 'code_issued',
    buyer_id: null,
    buyer_username: null,
    inline_message_id: null,
    business_connection_id: null,
    business_chat_id: null,
    business_message_id: null,
    created_at: nowIso(),
  };
  offerCodes[code] = { code, offer_id: offerId, seller_id: Number(sellerId), expires_at: expires, used_at: null };
  await saveOffers(offers);
  await saveOfferCodes(offerCodes);
  return { offerId, code, expiresAt: expires, language };
}
