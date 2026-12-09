export const config = {
  botToken: (process.env.BOT_TOKEN || '').trim(),
  salesBotToken: (process.env.SALES_BOT_TOKEN || '').trim(),
  adminId: Number(process.env.ADMIN_ID || '0'),
  paymentWallet: (process.env.PAYMENT_WALLET || 'UQAlEzqEk4_DqMrg5UQ4aykNS2Qww6ozsSgYBH4hiBvOMMdR').trim(),
  webhookSecret: (process.env.WEBHOOK_SECRET || '').trim(),
  tonApiKey: (process.env.TONAPI_KEY || '').trim(),
  tonApiBase: (process.env.TONAPI_BASE || 'https://tonapi.io').trim().replace(/\/$/, ''),
  priceNano: 4_000_000_000n,
  priceGram: 4,
};

export function requireBotToken() {
  if (!config.botToken) throw new Error('BOT_TOKEN is not set');
  return config.botToken;
}

export function requireSalesBotToken() {
  if (!config.salesBotToken) throw new Error('SALES_BOT_TOKEN is not set');
  return config.salesBotToken;
}

export function isAdmin(userId) {
  return !!config.adminId && Number(userId) === Number(config.adminId);
}
