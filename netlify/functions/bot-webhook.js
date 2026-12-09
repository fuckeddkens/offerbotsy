import { config as appConfig, requireBotToken, isAdmin } from './_lib/config.js';
import { TelegramApi, escapeHtml } from './_lib/telegram.js';
import {
  parseOffer, localizedOfferText, offerKeyboard, businessOfferKeyboard,
  giftTransferUrl, hasAccess, activateCode, genManualCode, createOffer,
  RECIPIENT,
} from './_lib/offers.js';
import { getOffers, saveOffers, getOfferCodes, saveOfferCodes, getActivationCodes, getLicenses, saveLicenses, nowIso, uid } from './_lib/db.js';

const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

export default async (req) => {
  if (req.method !== 'POST') return json(200, { ok: true, hint: 'POST Telegram updates here' });

  // Optional webhook secret check
  if (appConfig.webhookSecret) {
    const got = req.headers.get('x-telegram-bot-api-secret-token') || '';
    if (got !== appConfig.webhookSecret) return json(401, { ok: false, error: 'bad secret' });
  }

  let update;
  try { update = await req.json(); } catch { return json(400, { ok: false }); }

  const bot = new TelegramApi(requireBotToken());
  try {
    await handleUpdate(bot, update);
  } catch (e) {
    console.error('bot-webhook error', e?.stack || e);
    // Return 200 so Telegram doesn't retry endlessly on logic errors
  }
  return json(200, { ok: true });
};

export const config = { path: '/api/bot' };

async function handleUpdate(bot, update) {
  if (update.inline_query) return handleInline(bot, update.inline_query);
  if (update.callback_query) return handleCallback(bot, update.callback_query);
  if (update.business_message) return handleBusinessMessage(bot, update.business_message);
  const message = update.message || update.edited_message;
  if (message) return handleMessage(bot, message);
}

async function handleMessage(bot, message) {
  const text = (message.text || '').trim();
  const from = message.from;
  if (!from || from.is_bot) return;
  if (message.chat?.type !== 'private') {
    if (!text.startsWith('/')) return;
  }

  if (text.startsWith('/start')) {
    const activated = await hasAccess(from.id);
    const textToSend = activated
      ? (
          "Чтобы создать Business-оффер, отправь мне одной строкой ссылку на NFT, цену и язык:\n" +
          "<code>https://t.me/nft/ИМЯ_ПОДАРКА 500 ru</code>\n\n" +
          "Доступные языки:\n" +
          "<code>eng</code> — английский\n" +
          "<code>ru</code> — русский\n" +
          "<code>iran</code> — персидский (иранский)\n" +
          "<code>chin</code> — китайский"
        )
      : (
          "Для доступа введи одноразовый код командой <code>/activate КОД</code>.\n" +
          "Тариф: 4 GRAM, бессрочно.\n" +
          "Купить активацию @BuyKefonovOfferBot"
        );
    return bot.sendMessage({
      chat_id: message.chat.id,
      text: textToSend,
      parse_mode: 'HTML',
    });
  }

  if (text.startsWith('/myid')) {
    return bot.sendMessage({ chat_id: message.chat.id, text: `Твой Telegram ID: <code>${from.id}</code>`, parse_mode: 'HTML' });
  }

  if (text.startsWith('/activate')) {
    const parts = text.split(/\s+/);
    if (parts.length !== 2) {
      return bot.sendMessage({ chat_id: message.chat.id, text: 'Использование: <code>/activate КОД</code>', parse_mode: 'HTML' });
    }
    const res = await activateCode(from.id, parts[1]);
    if (!res.ok) return bot.sendMessage({ chat_id: message.chat.id, text: 'Код не найден или уже использован.' });
    return bot.sendMessage({ chat_id: message.chat.id, text: '✅ Доступ AquaOfferBot активирован навсегда.' });
  }

  if (text.startsWith('/genkey')) {
    if (!isAdmin(from.id)) return bot.sendMessage({ chat_id: message.chat.id, text: 'Эта команда доступна только администратору.' });
    const code = await genManualCode();
    return bot.sendMessage({ chat_id: message.chat.id, text: `Одноразовый код доступа (навсегда):\n<code>${code}</code>`, parse_mode: 'HTML' });
  }

  if (text.startsWith('/license')) {
    if (!isAdmin(from.id)) return bot.sendMessage({ chat_id: message.chat.id, text: 'Эта команда доступна только администратору.' });
    const licenses = await getLicenses();
    const codes = await getActivationCodes();
    const active = Object.values(licenses).filter(l => l.status === 'active').length;
    const unused = Object.values(codes).filter(c => !c.used_by).length;
    return bot.sendMessage({ chat_id: message.chat.id, text: `Активных лицензий: ${active}\nНеиспользованных кодов: ${unused}` });
  }

  if (text.startsWith('/mylicense')) {
    const licenses = await getLicenses();
    const row = licenses[String(from.id)];
    let details;
    if (row && row.status === 'active') {
      details = `✅ Лицензия активирована.\nДата: <code>${row.activated_at}</code>\nИсточник: <code>${row.source}</code>`;
    } else if (isAdmin(from.id)) {
      details = `👑 Администраторский бесплатный доступ активен.\nТестовая лицензия пока не активирована.`;
    } else {
      details = `❌ Активной лицензии нет. Используй /activate КОД.`;
    }
    return bot.sendMessage({ chat_id: message.chat.id, text: details, parse_mode: 'HTML' });
  }

  if (text.startsWith('/revoke')) {
    if (!isAdmin(from.id)) return bot.sendMessage({ chat_id: message.chat.id, text: 'Эта команда доступна только администратору.' });
    const parts = text.split(/\s+/);
    if (parts.length !== 2 || !/^\d+$/.test(parts[1])) {
      return bot.sendMessage({ chat_id: message.chat.id, text: 'Использование: /revoke TELEGRAM_ID' });
    }
    const licenses = await getLicenses();
    if (licenses[parts[1]]) { licenses[parts[1]].status = 'revoked'; await saveLicenses(licenses); }
    return bot.sendMessage({ chat_id: message.chat.id, text: 'Лицензия отключена.' });
  }

  if (text.startsWith('/paid')) {
    if (!isAdmin(from.id)) return bot.sendMessage({ chat_id: message.chat.id, text: 'Эта команда доступна только администратору.' });
    const parts = text.split(/\s+/);
    if (parts.length !== 2) return bot.sendMessage({ chat_id: message.chat.id, text: 'Использование: /paid ID_СДЕЛКИ' });
    const offerId = parts[1].trim();
    const offers = await getOffers();
    const row = offers[offerId];
    if (!row) return bot.sendMessage({ chat_id: message.chat.id, text: 'Предложение не найдено.' });
    if (row.status !== 'accepted') return bot.sendMessage({ chat_id: message.chat.id, text: `Нельзя отметить выплату: статус «${row.status}».` });
    row.status = 'paid';
    await saveOffers(offers);
    await bot.sendMessage({ chat_id: message.chat.id, text: `Выплата для сделки ${offerId} отмечена как выполненная.` });
    if (row.inline_message_id) {
      try {
        await bot.editMessageText({
          inline_message_id: row.inline_message_id,
          text:
            `🎁 <b>NFT-предложение</b>\n\n` +
            `<a href="${escapeHtml(row.gift_url)}">Открыть NFT</a>\n` +
            `Цена: <b>${row.price} ⭐</b>\n` +
            `Получатель NFT: <b>${RECIPIENT}</b>\n\n` +
            `✅ Вознаграждение в Telegram Stars отправлено.`,
          parse_mode: 'HTML',
        });
      } catch (e) { console.error('edit inline after paid failed', e.message); }
    }
    return;
  }

  // Non-command: create one-time offer code (private chat)
  if (message.chat?.type === 'private' && text && !text.startsWith('/')) {
    if (!(await hasAccess(from.id))) {
      return bot.sendMessage({ chat_id: message.chat.id, text: '🔒 Для создания офферов нужен активный доступ. Введи /activate КОД.' });
    }
    const parsed = parseOffer(text, { requireLanguage: true });
    if (!parsed) return;
    const { code, language } = await createOffer({
      sellerId: from.id,
      sellerUsername: from.username,
      giftUrl: parsed.url,
      price: parsed.price,
      language: parsed.language,
    });
    return bot.sendMessage({
      chat_id: message.chat.id,
      text:
        `Одноразовый код создан (действует 30 минут):\n\n` +
        `<code>!offer ${code}</code>\n\n` +
        `Язык оффера: <code>${language}</code>. Скопируй код и отправь покупателю в личный чат от своего подключённого Telegram Business-аккаунта.`,
      parse_mode: 'HTML',
    });
  }
}

async function handleInline(bot, query) {
  const user = query.from;
  if (!(await hasAccess(user.id))) {
    return bot.answerInlineQuery({
      inline_query_id: query.id,
      cache_time: 2,
      is_personal: true,
      results: [{
        type: 'article',
        id: 'activation_required',
        title: 'Требуется активация',
        description: 'Открой бота и активируй одноразовый код.',
        input_message_content: { message_text: '🔒 Для создания офферов активируй доступ в личном чате с ботом: /activate КОД.' },
      }],
    });
  }

  const parsed = parseOffer(query.query || '');
  if (!parsed) {
    return bot.answerInlineQuery({
      inline_query_id: query.id,
      cache_time: 1,
      is_personal: true,
      results: [{
        type: 'article',
        id: 'usage',
        title: 'Создать NFT-предложение',
        description: 'Введи: ссылка на NFT, цена и язык (eng/ru/iran/chin)',
        input_message_content: {
          message_text:
            "Чтобы создать предложение, введи после @aquaofferbot:\n" +
            "<code>https://t.me/nft/ИМЯ_ПОДАРКА 500 ru</code>\n" +
            "Языки: eng — английский, ru — русский, iran — персидский, chin — китайский.",
          parse_mode: 'HTML',
        },
      }],
    });
  }

  const offerId = uid(12);
  const offers = await getOffers();
  offers[offerId] = {
    id: offerId,
    seller_id: Number(user.id),
    seller_username: user.username || null,
    gift_url: parsed.url,
    price: parsed.price,
    language: parsed.language,
    status: 'active',
    buyer_id: null,
    buyer_username: null,
    inline_message_id: null,
    business_connection_id: null,
    business_chat_id: null,
    business_message_id: null,
    created_at: nowIso(),
  };
  await saveOffers(offers);

  return bot.answerInlineQuery({
    inline_query_id: query.id,
    cache_time: 0,
    is_personal: true,
    results: [{
      type: 'article',
      id: offerId,
      title: `NFT-предложение — ${parsed.price} ⭐`,
      description: `NFT → ${RECIPIENT}`,
      input_message_content: {
        message_text: localizedOfferText(parsed.url, parsed.price, user.username, parsed.language),
        parse_mode: 'HTML',
        disable_web_page_preview: false,
      },
      reply_markup: offerKeyboard(offerId, parsed.language),
    }],
  });
}

async function handleBusinessMessage(bot, message) {
  const from = message.from;
  const text = (message.text || '').trim();
  const match = text.match(/^!offer\s+([A-Z0-9]{4,12})$/i);
  if (!match || !message.business_connection_id || !from) return;
  if (!(await hasAccess(from.id))) return;

  const code = match.group(1).toUpperCase();
  const now = nowIso();
  const codes = await getOfferCodes();
  const offers = await getOffers();
  const codeRow = codes[code];
  if (!codeRow) { console.warn('business: code not found', code); return; }
  const offer = offers[codeRow.offer_id];
  if (!offer) return;
  if (codeRow.seller_id !== from.id) { console.warn('business: seller mismatch', code); return; }
  if (codeRow.used_at || offer.status !== 'code_issued') { console.warn('business: used/unavailable', code); return; }
  if (codeRow.expires_at <= now) {
    offer.status = 'code_expired';
    await saveOffers(offers);
    return;
  }

  // mark sending
  codeRow.used_at = now;
  offer.status = 'business_sending';
  await saveOfferCodes(codes);
  await saveOffers(offers);

  let sent;
  try {
    sent = await bot.sendMessage({
      chat_id: message.chat.id,
      business_connection_id: message.business_connection_id,
      text: localizedOfferText(offer.gift_url, offer.price, offer.seller_username, offer.language),
      parse_mode: 'HTML',
      reply_markup: businessOfferKeyboard(offer.id, offer.language),
      disable_web_page_preview: false,
    });
  } catch (e) {
    console.error('send business card failed', e.message);
    codeRow.used_at = null;
    offer.status = 'code_issued';
    await saveOfferCodes(codes);
    await saveOffers(offers);
    return;
  }

  offer.status = 'active';
  offer.business_connection_id = message.business_connection_id;
  offer.business_chat_id = sent.chat.id;
  offer.business_message_id = sent.message_id;
  await saveOffers(offers);

  try {
    await bot.deleteBusinessMessages({
      business_connection_id: message.business_connection_id,
      message_ids: [message.message_id],
    });
  } catch (e) {
    console.error('delete business command failed (maybe unsupported):', e.message);
  }
}

function businessTargetValid(row, callback) {
  const msg = callback.message;
  if (!msg || !row.business_connection_id) return false;
  return msg.chat.id === row.business_chat_id && msg.message_id === row.business_message_id;
}

async function handleCallback(bot, callback) {
  const data = callback.data || '';
  const from = callback.from;
  if (!data) return;

  if (data === 'noop') {
    return bot.answerCallbackQuery({ callback_query_id: callback.id, text: 'Статус предложения обновлён.' });
  }

  if (data.startsWith('baccept:') || data.startsWith('bdecline:')) {
    return handleBusinessCallback(bot, callback, data);
  }

  if (data.startsWith('accept:') || data.startsWith('decline:')) {
    return handleInlineCallback(bot, callback, data);
  }
}

async function handleInlineCallback(bot, callback, data) {
  const [action, offerId] = data.split(':');
  const offers = await getOffers();
  const row = offers[offerId];
  if (!row) return bot.answerCallbackQuery({ callback_query_id: callback.id, text: 'Предложение не найдено.', show_alert: true });

  if (action === 'accept') {
    if (row.status !== 'active') return bot.answerCallbackQuery({ callback_query_id: callback.id, text: 'Это предложение уже обработано.', show_alert: true });
    if (callback.from.id === row.seller_id) return bot.answerCallbackQuery({ callback_query_id: callback.id, text: 'Нельзя принять собственное предложение.', show_alert: true });
    row.status = 'accepted';
    row.buyer_id = callback.from.id;
    row.buyer_username = callback.from.username || null;
    row.inline_message_id = callback.inline_message_id || row.inline_message_id;
    await saveOffers(offers);
    await bot.answerCallbackQuery({ callback_query_id: callback.id });

    try {
      await bot.sendMessage({
        chat_id: row.seller_id,
        text:
          `🔔 Покупатель принял NFT-предложение.\n` +
          `Сделка: <code>${offerId}</code>\n` +
          `Цена: <b>${row.price} ⭐</b>\n` +
          `Получатель NFT: <b>${RECIPIENT}</b>\n` +
          `Покупатель: ${callback.from.username ? '@' + callback.from.username : 'без username'}`,
        parse_mode: 'HTML',
      });
    } catch (e) { console.log('notify seller failed', e.message); }

    try {
      const transferUrl = giftTransferUrl(row.seller_username);
      const keyboard = [[{ text: '⏳ Ожидание подтверждения', callback_data: 'noop' }]];
      if (transferUrl) keyboard.push([{ text: '🎁 Передать подарок', url: transferUrl }]);
      await bot.editMessageReplyMarkup({ inline_message_id: callback.inline_message_id, reply_markup: { inline_keyboard: keyboard } });
    } catch (e) { console.error('edit inline markup failed', e.message); }
    return;
  }

  if (action === 'decline') {
    if (row.status !== 'active') return bot.answerCallbackQuery({ callback_query_id: callback.id, text: 'Предложение уже обработано.', show_alert: true });
    row.status = 'declined';
    await saveOffers(offers);
    await bot.answerCallbackQuery({ callback_query_id: callback.id, text: 'Предложение отклонено.' });
    try { await bot.sendMessage({ chat_id: row.seller_id, text: `❌ Предложение <code>${offerId}</code> отклонено.`, parse_mode: 'HTML' }); } catch {}
    try {
      await bot.editMessageReplyMarkup({
        inline_message_id: callback.inline_message_id,
        reply_markup: { inline_keyboard: [[{ text: '❌ Предложение отклонено', callback_data: 'noop' }]] },
      });
    } catch (e) { console.error('edit declined inline failed', e.message); }
  }
}

async function handleBusinessCallback(bot, callback, data) {
  const [action, offerId] = data.split(':');
  const offers = await getOffers();
  const row = offers[offerId];
  if (!row || !row.business_connection_id) {
    return bot.answerCallbackQuery({ callback_query_id: callback.id, text: 'Предложение уже обработано или недоступно.', show_alert: true });
  }
  if (!businessTargetValid(row, callback)) {
    return bot.answerCallbackQuery({ callback_query_id: callback.id, text: 'Не удалось подтвердить Business-сообщение.', show_alert: true });
  }

  if (action === 'baccept') {
    if (row.status !== 'active') return bot.answerCallbackQuery({ callback_query_id: callback.id, text: 'Предложение уже обработано или недоступно.', show_alert: true });
    if (callback.from.id === row.seller_id) return bot.answerCallbackQuery({ callback_query_id: callback.id, text: 'Нельзя принять собственное предложение.', show_alert: true });
    row.status = 'accepted';
    row.buyer_id = callback.from.id;
    row.buyer_username = callback.from.username || null;
    await saveOffers(offers);
    await bot.answerCallbackQuery({ callback_query_id: callback.id });

    try {
      await bot.sendMessage({
        chat_id: row.seller_id,
        text:
          `🔔 Покупатель принял Business NFT-предложение.\n` +
          `Сделка: <code>${offerId}</code>\nЦена: <b>${row.price} ⭐</b>\n` +
          `Покупатель: ${callback.from.username ? '@' + callback.from.username : 'без username'}`,
        parse_mode: 'HTML',
      });
    } catch (e) { console.log('notify seller failed', e.message); }

    try {
      const transferUrl = giftTransferUrl(row.seller_username);
      const keyboard = [[{ text: '⏳ Ожидание подтверждения', callback_data: 'noop' }]];
      if (transferUrl) keyboard.push([{ text: '🎁 Передать подарок', url: transferUrl }]);
      await bot.editMessageReplyMarkup({
        chat_id: row.business_chat_id,
        message_id: row.business_message_id,
        business_connection_id: row.business_connection_id,
        reply_markup: { inline_keyboard: keyboard },
      });
    } catch (e) { console.error('edit business markup failed', e.message); }
    return;
  }

  if (action === 'bdecline') {
    if (row.status !== 'active') return bot.answerCallbackQuery({ callback_query_id: callback.id, text: 'Предложение уже обработано.', show_alert: true });
    row.status = 'declined';
    await saveOffers(offers);
    await bot.answerCallbackQuery({ callback_query_id: callback.id, text: 'Предложение отклонено.' });
    try { await bot.sendMessage({ chat_id: row.seller_id, text: `❌ Business-предложение <code>${offerId}</code> отклонено.`, parse_mode: 'HTML' }); } catch {}
    try {
      await bot.editMessageReplyMarkup({
        chat_id: row.business_chat_id,
        message_id: row.business_message_id,
        business_connection_id: row.business_connection_id,
        reply_markup: { inline_keyboard: [[{ text: '❌ Предложение отклонено', callback_data: 'noop' }]] },
      });
    } catch (e) { console.error('edit business declined failed', e.message); }
  }
}
