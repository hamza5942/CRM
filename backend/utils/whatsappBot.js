async function sendWhatsAppMessage(to, message) {
  const url = process.env.WHATSAPP_BOT_SEND_URL;
  const secret = process.env.WHATSAPP_BOT_SECRET;
  if (!url || !secret) {
    throw new Error('WhatsApp bot is not configured (WHATSAPP_BOT_SEND_URL / WHATSAPP_BOT_SECRET).');
  }
  if (typeof fetch !== 'function') {
    throw new Error('WhatsApp alerts require a Node.js version with built-in fetch support.');
  }

  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-bot-secret': secret },
    body: JSON.stringify({ to, message }),
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) {
    const body = await response.text().catch(() => '');
    throw new Error(`WhatsApp bot returned HTTP ${response.status}${body ? `: ${body.slice(0, 300)}` : ''}.`);
  }
  return response;
}

module.exports = { sendWhatsAppMessage };
