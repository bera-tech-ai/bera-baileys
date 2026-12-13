// Same bot, Baileys style — BERACHAT_BOT_TOKEN=bcb_... node examples/ping-bot.js
const { default: makeWASocket } = require('..');
const sock = makeWASocket({ auth: { token: process.env.BERACHAT_BOT_TOKEN } });
sock.ev.on('connection.update', ({ connection }) => console.log('connection:', connection));
sock.ev.on('messages.upsert', async ({ messages }) => {
  const m = messages[0];
  const text = m.message?.conversation || m.message?.extendedTextMessage?.text || '';
  if (text.trim() === '.ping') await sock.sendMessage(m.key.remoteJid, { text: 'pong 🏓' }, { quoted: m });
});
