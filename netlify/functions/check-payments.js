import { config as appConfig } from './_lib/config.js';
import { TelegramApi } from './_lib/telegram.js';
import { autoCheckPayments } from './sales-webhook.js';

// Netlify scheduled function (configured in netlify.toml as well).
export default async () => {
  if (!appConfig.salesBotToken) {
    console.log('check-payments: SALES_BOT_TOKEN not set, skipping');
    return new Response('skipped');
  }
  const bot = new TelegramApi(appConfig.salesBotToken);
  const result = await autoCheckPayments(bot, { notifyBuyer: true });
  console.log('check-payments result:', JSON.stringify(result));
  return new Response(JSON.stringify(result), { status: 200, headers: { 'content-type': 'application/json' } });
};

export const config = {
  schedule: '*/2 * * * *',
};
