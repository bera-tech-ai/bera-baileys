// BeraChat ping bot — BERACHAT_BOT_TOKEN=bcb_... node examples/ping-bot.js
const { BeraChatBot } = require('..');
const bot = new BeraChatBot({ token: process.env.BERACHAT_BOT_TOKEN });
bot.on('ready', (me) => console.log('Online as', me.name, '@' + me.username));
bot.on('message', async (msg) => {
  if ((msg.body || '').trim() === '.ping') await bot.reply(msg, 'pong 🏓');
});
bot.connect().catch((e) => { console.error(e.message); process.exit(1); });
