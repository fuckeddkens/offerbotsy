import { config as appConfig } from './_lib/config.js';
import { TelegramApi } from './_lib/telegram.js';

const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

export default async (req) => {
  const url = new URL(req.url);
  const secret = url.searchParams.get('secret') || '';

  if (!appConfig.webhookSecret) {
    return json(500, { ok: false, error: 'WEBHOOK_SECRET is not set in environment. Set it first to protect setup.' });
  }
  if (secret !== appConfig.webhookSecret) {
    return json(401, { ok: false, error: 'Invalid secret. Use /api/setup?secret=YOUR_WEBHOOK_SECRET' });
  }

  const origin = url.origin;
  const botWebhook = `${origin}/api/bot`;
  const salesWebhook = `${origin}/api/sales`;
  const results = {};

  if (appConfig.botToken) {
    const bot = new TelegramApi(appConfig.botToken);
    try {
      const me = await bot.getMe();
      const set = await bot.setWebhook({
        url: botWebhook,
        secret_token: appConfig.webhookSecret,
        allowed_updates: ['message', 'edited_message', 'callback_query', 'inline_query', 'business_message'],
        drop_pending_updates: false,
      });
      results.bot = { ok: true, me: { id: me.id, username: me.username }, webhook: botWebhook, result: set };
    } catch (e) {
      results.bot = { ok: false, error: e.message, webhook: botWebhook };
    }
  } else {
    results.bot = { ok: false, error: 'BOT_TOKEN not set' };
  }

  if (appConfig.salesBotToken) {
    const bot = new TelegramApi(appConfig.salesBotToken);
    try {
      const me = await bot.getMe();
      const set = await bot.setWebhook({
        url: salesWebhook,
        secret_token: appConfig.webhookSecret,
        allowed_updates: ['message', 'callback_query'],
        drop_pending_updates: false,
      });
      results.sales = { ok: true, me: { id: me.id, username: me.username }, webhook: salesWebhook, result: set };
    } catch (e) {
      results.sales = { ok: false, error: e.message, webhook: salesWebhook };
    }
  } else {
    results.sales = { ok: false, error: 'SALES_BOT_TOKEN not set' };
  }

  return json(200, { ok: true, results });
};

export const config = { path: '/api/setup' };
