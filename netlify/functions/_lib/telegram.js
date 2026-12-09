export class TelegramApi {
  constructor(token) {
    this.token = token;
    this.base = `https://api.telegram.org/bot${token}`;
  }

  async call(method, payload = {}) {
    const res = await fetch(`${this.base}/${method}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) {
      const desc = data?.description || `HTTP ${res.status}`;
      const err = new Error(`Telegram ${method} failed: ${desc}`);
      err.response = data;
      err.status = res.status;
      throw err;
    }
    return data.result;
  }

  // Convenience wrappers
  sendMessage(payload) { return this.call('sendMessage', payload); }
  editMessageText(payload) { return this.call('editMessageText', payload); }
  editMessageReplyMarkup(payload) { return this.call('editMessageReplyMarkup', payload); }
  answerCallbackQuery(payload) { return this.call('answerCallbackQuery', payload); }
  answerInlineQuery(payload) { return this.call('answerInlineQuery', payload); }
  deleteBusinessMessages(payload) { return this.call('deleteBusinessMessages', payload); }
  setWebhook(payload) { return this.call('setWebhook', payload); }
  getWebhookInfo() { return this.call('getWebhookInfo', {}); }
  getMe() { return this.call('getMe', {}); }
}

export function escapeHtml(str = '') {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
