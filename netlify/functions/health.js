import { config as appConfig } from './_lib/config.js';
import { getOrders, getLicenses, getActivationCodes, getOffers } from './_lib/db.js';

const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

export default async (req) => {
  const url = new URL(req.url);
  const secret = url.searchParams.get('secret') || '';
  // Basic info is public; detailed info requires secret
  const detailed = appConfig.webhookSecret && secret === appConfig.webhookSecret;

  const base = {
    ok: true,
    service: 'AquaOfferBot (Netlify)',
    time: new Date().toISOString(),
    config: {
      hasBotToken: !!appConfig.botToken,
      hasSalesBotToken: !!appConfig.salesBotToken,
      hasAdminId: !!appConfig.adminId,
      hasWebhookSecret: !!appConfig.webhookSecret,
      hasTonApiKey: !!appConfig.tonApiKey,
      paymentWallet: appConfig.paymentWallet ? appConfig.paymentWallet.slice(0, 6) + '...' + appConfig.paymentWallet.slice(-4) : null,
      priceGram: appConfig.priceGram,
    },
  };

  if (!detailed) return json(200, base);

  try {
    const [orders, licenses, codes, offers] = await Promise.all([getOrders(), getLicenses(), getActivationCodes(), getOffers()]);
    const orderList = Object.values(orders);
    base.stats = {
      offers: Object.keys(offers).length,
      licenses: Object.keys(licenses).length,
      activationCodes: Object.keys(codes).length,
      ordersTotal: orderList.length,
      ordersPending: orderList.filter(o => o.status === 'pending').length,
      ordersApproved: orderList.filter(o => o.status === 'approved').length,
      ordersRejected: orderList.filter(o => o.status === 'rejected').length,
    };
  } catch (e) {
    base.storageError = e.message;
  }

  return json(200, base);
};

export const config = { path: '/api/health' };
