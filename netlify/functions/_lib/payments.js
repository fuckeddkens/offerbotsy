import { config } from './config.js';

const NANO = 1_000_000_000n;

function headers() {
  const h = { accept: 'application/json' };
  if (config.tonApiKey) h['Authorization'] = `Bearer ${config.tonApiKey}`;
  return h;
}

async function fetchJson(url) {
  const res = await fetch(url, { headers: headers() });
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch { data = { raw: text }; }
  if (!res.ok) {
    const msg = data?.error || data?.message || text.slice(0, 200);
    const err = new Error(`TonAPI ${res.status}: ${msg}`);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

/**
 * Fetch recent account events and return normalized incoming TON transfers.
 * Uses TonAPI: GET /v2/accounts/{account_id}/events
 *
 * Safety model (matches README intent, automated):
 * - only successful TonTransfer actions
 * - exact memo (comment) match
 * - exact amount match (4 GRAM = 4_000_000_000 nano)
 * - tx/event id must not be reused
 */
export async function fetchRecentIncomingTransfers(limit = 100) {
  const account = encodeURIComponent(config.paymentWallet);
  const url = `${config.tonApiBase}/v2/accounts/${account}/events?limit=${limit}`;
  const data = await fetchJson(url);
  const events = Array.isArray(data?.events) ? data.events : [];
  const transfers = [];

  for (const ev of events) {
    const eventId = String(ev.event_id || ev.eventId || '').trim();
    if (!eventId) continue;
    const actions = Array.isArray(ev.actions) ? ev.actions : [];

    for (const action of actions) {
      if (!action || action.type !== 'TonTransfer') continue;
      if (action.status && action.status !== 'ok') continue;

      const t = action.TonTransfer || action.ton_transfer || {};
      const amount = BigInt(String(t.amount ?? '0'));
      const comment = String(t.comment || '').trim();
      if (amount <= 0n || !comment) continue;

      const sender = t.sender?.address || t.sender?.address_raw || '';
      const recipient = t.recipient?.address || t.recipient?.address_raw || '';

      transfers.push({
        eventId,
        txHash: eventId, // stable unique id used for idempotency
        amountNano: amount,
        comment,
        sender,
        recipient,
        actionStatus: action.status || 'ok',
      });
    }
  }

  return transfers;
}

/**
 * Match pending orders to transfers.
 * Each txHash can be used once; each order matches at most one transfer.
 */
export function matchOrdersToTransfers(pendingOrders, transfers, usedTxHashes = []) {
  const matches = [];
  const used = new Set((usedTxHashes || []).map(v => String(v)));

  for (const order of pendingOrders) {
    const expectedAmount = BigInt(String(order.amount_nano));
    const expectedMemo = String(order.memo || '').trim();
    if (!expectedMemo) continue;

    const hit = transfers.find((tr) => {
      const tx = String(tr.txHash || '');
      if (!tx || used.has(tx)) return false;
      if (String(tr.comment || '').trim() !== expectedMemo) return false;
      if (BigInt(tr.amountNano) !== expectedAmount) return false;
      return true;
    });

    if (hit) {
      used.add(String(hit.txHash));
      matches.push({ order, transfer: hit });
    }
  }

  return matches;
}

export function formatNano(nano) {
  const n = BigInt(String(nano));
  const whole = n / NANO;
  const frac = n % NANO;
  if (frac === 0n) return `${whole}`;
  const fracStr = frac.toString().padStart(9, '0').replace(/0+$/, '');
  return `${whole}.${fracStr}`;
}
