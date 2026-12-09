import { config as appConfig, requireSalesBotToken, isAdmin } from './_lib/config.js';
import { TelegramApi } from './_lib/telegram.js';
import { getOrders, saveOrders, getActivationCodes, saveActivationCodes, nowIso, tokenHex } from './_lib/db.js';
import { fetchRecentIncomingTransfers, matchOrdersToTransfers, formatNano } from './_lib/payments.js';

const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

export default async (req) => {
  if (req.method !== 'POST') return json(200, { ok: true, hint: 'POST Telegram updates here' });

  if (appConfig.webhookSecret) {
    const got = req.headers.get('x-telegram-bot-api-secret-token') || '';
    if (got !== appConfig.webhookSecret) return json(401, { ok: false, error: 'bad secret' });
  }

  let update;
  try { update = await req.json(); } catch { return json(400, { ok: false }); }

  const bot = new TelegramApi(requireSalesBotToken());
  try {
    await handleUpdate(bot, update);
  } catch (e) {
    console.error('sales-webhook error', e?.stack || e);
  }
  return json(200, { ok: true });
};

export const config = { path: '/api/sales' };

async function handleUpdate(bot, update) {
  if (update.callback_query) return handleCallback(bot, update.callback_query);
  const message = update.message || update.edited_message;
  if (!message || !message.from || message.from.is_bot) return;
  const text = (message.text || '').trim();

  if (text.startsWith('/start')) {
    return bot.sendMessage({
      chat_id: message.chat.id,
      text:
        "AquaOfferBot — бессрочный доступ за 4 GRAM.\n\n" +
        "Нажми «Купить доступ», чтобы получить уникальный комментарий для платежа.\n" +
        "После оплаты нажми «Проверить оплату» — бот проверит блокчейн автоматически.",
      reply_markup: { inline_keyboard: [[{ text: 'Купить доступ — 4 GRAM', callback_data: 'buy' }]] },
    });
  }

  if (text.startsWith('/testbuy')) {
    if (!isAdmin(message.from.id)) return;
    return handleTestBuy(bot, message);
  }

  if (text.startsWith('/orders')) {
    if (!isAdmin(message.from.id)) return;
    return handleOrders(bot, message);
  }

  if (text.startsWith('/approve')) {
    if (!isAdmin(message.from.id)) return;
    return handleApprove(bot, message);
  }

  if (text.startsWith('/reject')) {
    if (!isAdmin(message.from.id)) return;
    return handleReject(bot, message);
  }

  if (text.startsWith('/check')) {
    // /check ORDER_ID - manual trigger for a specific order (or latest pending)
    return handleManualCheck(bot, message);
  }
}

async function handleCallback(bot, callback) {
  const data = callback.data || '';
  const from = callback.from;
  if (data === 'buy') {
    return createOrder(bot, callback);
  }
  if (data.startsWith('check:')) {
    const orderId = data.split(':')[1];
    await bot.answerCallbackQuery({ callback_query_id: callback.id, text: 'Проверяю оплату в блокчейне...' });
    const result = await autoCheckPayments(bot, { orderId, notifyBuyer: true, buyerChatId: from.id });
    if (!result.matchedCount) {
      // send a follow-up message (can't edit reliably without message context complexity)
      try {
        await bot.sendMessage({
          chat_id: from.id,
          text: result.error
            ? `⚠️ Не удалось проверить оплату автоматически: ${result.error}\nПопробуйте ещё раз через минуту или дождитесь проверки администратором.`
            : `Пока не вижу подходящий перевод для этого заказа.\n\nПроверьте: сумма ровно 4 GRAM, комментарий указан верно, перевод уже прошёл в сети. Если всё верно — подождите минуту и нажмите «Проверить оплату» снова.`,
          parse_mode: 'HTML',
        });
      } catch (e) { console.error('send check result failed', e.message); }
    }
    return;
  }
  if (data === 'noop') {
    return bot.answerCallbackQuery({ callback_query_id: callback.id });
  }
}

function makeOrderId() {
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  return Array.from(bytes).map(x => x.toString(16).padStart(2, '0')).join('').toUpperCase();
}

async function createOrder(bot, callback) {
  const user = callback.from;
  const orderId = makeOrderId();
  const memo = `AQUA-${orderId}`;
  const now = nowIso();
  const orders = await getOrders();

  // Prevent duplicate pending orders spam? allow but it's fine.
  orders[orderId] = {
    id: orderId,
    buyer_id: Number(user.id),
    buyer_username: user.username || null,
    amount_nano: String(appConfig.priceNano),
    memo,
    status: 'pending',
    tx_hash: null,
    activation_code: null,
    created_at: now,
    approved_at: null,
    test_mode: 0,
  };
  await saveOrders(orders);

  const payUrl = `ton://transfer/${appConfig.paymentWallet}?amount=${appConfig.priceNano.toString()}&text=${encodeURIComponent(memo)}`;
  const tonkeeperUrl = `https://app.tonkeeper.com/transfer/${appConfig.paymentWallet}?amount=${appConfig.priceNano.toString()}&text=${encodeURIComponent(memo)}`;

  await bot.sendMessage({
    chat_id: callback.message.chat.id,
    text:
      `Заказ создан.\n` +
      `Сумма: <b>4 GRAM</b>\n` +
      `Комментарий к переводу: <code>${memo}</code>\n\n` +
      `Отправь ровно 4 GRAM с этим комментарием на адрес:\n<code>${appConfig.paymentWallet}</code>\n\n` +
      `После перевода нажми «✅ Я оплатил — проверить». Бот проверит блокчейн автоматически и сразу выдаст код. ` +
      `Если автопроверка не сработает — администратор подтвердит вручную.`,
    parse_mode: 'HTML',
    reply_markup: {
      inline_keyboard: [
        [{ text: 'Открыть в TON-кошельке', url: payUrl }],
        [{ text: 'Открыть в Tonkeeper (web)', url: tonkeeperUrl }],
        [{ text: '✅ Я оплатил — проверить', callback_data: `check:${orderId}` }],
      ],
    },
  });
  await bot.answerCallbackQuery({ callback_query_id: callback.id });
}

async function handleTestBuy(bot, message) {
  const orderId = 'TEST' + makeOrderId().slice(0, 8);
  const memo = `AQUA-TEST-${orderId}`;
  const now = nowIso();
  const code = tokenHex(5);
  const orders = await getOrders();
  const codes = await getActivationCodes();
  orders[orderId] = {
    id: orderId,
    buyer_id: Number(message.from.id),
    buyer_username: message.from.username || null,
    amount_nano: '0',
    memo,
    status: 'approved',
    tx_hash: null,
    activation_code: code,
    created_at: now,
    approved_at: now,
    test_mode: 1,
  };
  codes[code] = { code, created_at: now, used_by: null, used_at: null };
  await saveOrders(orders);
  await saveActivationCodes(codes);

  await bot.sendMessage({
    chat_id: message.chat.id,
    text:
      `🧪 <b>ТЕСТОВАЯ ПОКУПКА СОЗДАНА БЕСПЛАТНО</b>\n` +
      `Заказ: <code>${orderId}</code>\n` +
      `Код активации: <code>${code}</code>\n\n` +
      `Оплата не списывалась и блокчейн не проверялся.\n` +
      `Теперь открой основной AquaOfferBot и отправь ему: <code>/activate ${code}</code>\n` +
      `После активации проверь результат командой /mylicense. Тестовый заказ помечен отдельно и не считается выручкой.`,
    parse_mode: 'HTML',
  });
}

async function handleOrders(bot, message) {
  const orders = await getOrders();
  const rows = Object.values(orders).sort((a, b) => (b.created_at || '').localeCompare(a.created_at || '')).slice(0, 20);
  if (!rows.length) return bot.sendMessage({ chat_id: message.chat.id, text: 'Заказов пока нет.' });
  const lines = rows.map(r => `${r.id} | user ${r.buyer_id} | ${r.test_mode ? 'TEST / FREE' : '4 GRAM'} | ${r.memo} | ${r.status}${r.tx_hash ? ' | tx:' + String(r.tx_hash).slice(0, 10) + '...' : ''}`);
  await bot.sendMessage({ chat_id: message.chat.id, text: `<b>Последние заказы:</b>\n<code>${lines.join('\n')}</code>`, parse_mode: 'HTML' });
}

async function handleApprove(bot, message) {
  const args = (message.text || '').trim().split(/\s+/);
  if (args.length < 2) {
    return bot.sendMessage({ chat_id: message.chat.id, text: 'Использование: /approve ORDER_ID [TX_HASH]\nСначала самостоятельно проверь входящий перевод в блокчейне (или используй автопроверку).' });
  }
  const orderId = args[1].toUpperCase();
  const txHash = args[2] ? args[2].trim() : null;
  const result = await approveOrder(bot, { orderId, txHash, adminChatId: message.chat.id, notifyBuyer: true });
  if (result.error) return bot.sendMessage({ chat_id: message.chat.id, text: result.error });
  return bot.sendMessage({ chat_id: message.chat.id, text: `Заказ ${orderId} подтверждён. Код: <code>${result.code}</code>`, parse_mode: 'HTML' });
}

async function handleReject(bot, message) {
  const args = (message.text || '').trim().split(/\s+/);
  if (args.length !== 2) return bot.sendMessage({ chat_id: message.chat.id, text: 'Использование: /reject ORDER_ID' });
  const orderId = args[1].toUpperCase();
  const orders = await getOrders();
  const row = orders[orderId];
  if (!row || row.status !== 'pending') {
    return bot.sendMessage({ chat_id: message.chat.id, text: 'Заказ не найден или уже обработан.' });
  }
  row.status = 'rejected';
  await saveOrders(orders);
  return bot.sendMessage({ chat_id: message.chat.id, text: 'Заказ отклонён.' });
}

async function handleManualCheck(bot, message) {
  // Check pending orders for this user (or a specific one if provided)
  const args = (message.text || '').trim().split(/\s+/);
  const orderId = args[1] ? args[1].toUpperCase() : null;
  await bot.sendMessage({ chat_id: message.chat.id, text: '🔎 Проверяю оплату в блокчейне...' });
  const result = await autoCheckPayments(bot, { orderId, buyerId: isAdmin(message.from.id) ? null : message.from.id, notifyBuyer: true, buyerChatId: message.chat.id });
  if (result.error) {
    return bot.sendMessage({ chat_id: message.chat.id, text: `⚠️ Ошибка автопроверки: ${result.error}` });
  }
  if (!result.matchedCount) {
    return bot.sendMessage({ chat_id: message.chat.id, text: 'Подходящих подтверждённых переводов пока не найдено. Если вы только что оплатили — подождите немного и попробуйте снова.' });
  }
  // matched orders already notified individually
}

export async function approveOrder(bot, { orderId, txHash = null, notifyBuyer = true }) {
  const orders = await getOrders();
  const codes = await getActivationCodes();
  const row = orders[orderId];
  if (!row) return { error: 'Заказ не найден.' };
  if (row.status !== 'pending') return { error: 'Заказ уже обработан.' };

  if (txHash) {
    const clash = Object.values(orders).find(o => o.tx_hash && String(o.tx_hash) === String(txHash) && o.id !== orderId);
    if (clash) return { error: 'Этот tx_hash уже привязан к другому заказу.' };
  }

  const now = nowIso();
  let code;
  do { code = tokenHex(5); } while (codes[code]);
  codes[code] = { code, created_at: now, used_by: null, used_at: null };
  row.status = 'approved';
  row.tx_hash = txHash || row.tx_hash || null;
  row.activation_code = code;
  row.approved_at = now;
  await saveOrders(orders);
  await saveActivationCodes(codes);

  if (notifyBuyer) {
    try {
      await bot.sendMessage({
        chat_id: row.buyer_id,
        text:
          `✅ Оплата подтверждена! Твой бессрочный код доступа:\n<code>${code}</code>\n\n` +
          `Открой основной AquaOfferBot и введи /activate ${code}.`,
        parse_mode: 'HTML',
      });
    } catch (e) {
      console.error('notify buyer failed', e.message);
    }
  }

  return { ok: true, code, order: row };
}

/**
 * Auto-check pending orders against TonAPI. Can be scoped to one order or one buyer.
 */
export async function autoCheckPayments(bot, { orderId = null, buyerId = null, notifyBuyer = true, buyerChatId = null } = {}) {
  const orders = await getOrders();
  let pending = Object.values(orders).filter(o => o.status === 'pending' && !o.test_mode);
  if (orderId) pending = pending.filter(o => o.id === orderId);
  if (buyerId) pending = pending.filter(o => Number(o.buyer_id) === Number(buyerId));
  if (!pending.length) return { ok: true, matchedCount: 0, checked: 0 };

  let transfers;
  try {
    transfers = await fetchRecentIncomingTransfers(100);
  } catch (e) {
    console.error('TonAPI fetch failed', e.message);
    return { ok: false, error: `TonAPI: ${e.message}`, matchedCount: 0 };
  }

  const usedTxHashes = Object.values(orders).map(o => o.tx_hash).filter(Boolean);
  const matches = matchOrdersToTransfers(pending, transfers, usedTxHashes);

  let matchedCount = 0;
  for (const { order, transfer } of matches) {
    const res = await approveOrder(bot, { orderId: order.id, txHash: transfer.txHash, notifyBuyer });
    if (res.ok) {
      matchedCount++;
      // Notify admin too
      if (appConfig.adminId) {
        try {
          await bot.sendMessage({
            chat_id: appConfig.adminId,
            text:
              `💰 Автопроверка: оплата подтверждена.\n` +
              `Заказ: <code>${order.id}</code>\n` +
              `Покупатель: <code>${order.buyer_id}</code> ${order.buyer_username ? '@' + order.buyer_username : ''}\n` +
              `Сумма: ${formatNano(order.amount_nano)} GRAM\n` +
              `Memo: <code>${order.memo}</code>\n` +
              `Tx: <code>${String(transfer.txHash).slice(0, 20)}...</code>`,
            parse_mode: 'HTML',
          });
        } catch (e) { console.error('notify admin failed', e.message); }
      }
    } else {
      console.error('approveOrder failed for matched order', order.id, res.error);
    }
  }

  return { ok: true, matchedCount, checked: pending.length, transfersSeen: transfers.length };
}
