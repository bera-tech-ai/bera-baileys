'use strict';
/**
 * @beratech/baileys-compat — run a Baileys bot on BeraChat.
 *
 * Change ONE import and swap QR pairing for a bot token:
 *
 *   // before: const { default: makeWASocket } = require('bera-baileys');
 *   const { default: makeWASocket } = require('@beratech/baileys-compat');
 *   const sock = makeWASocket({ auth: { token: process.env.BERACHAT_BOT_TOKEN } });
 *   sock.ev.on('connection.update', ({ connection }) => { ... });
 *   sock.ev.on('messages.upsert', async ({ messages }) => {
 *     const m = messages[0];
 *     const text = m.message?.conversation || m.message?.extendedTextMessage?.text;
 *     if (text === '.ping') await sock.sendMessage(m.key.remoteJid, { text: 'pong' });
 *   });
 *
 * JIDs on BeraChat: `<userId>@berachat` (DM), `<chatId>@g.berachat` (group),
 * `<chatId>@channel.berachat`, status = `status@broadcast`.
 * Raw BeraChat ids are also accepted everywhere a JID is.
 *
 * Tier 1 (core) is fully implemented. WhatsApp-only methods throw a clear
 * "not available on BeraChat" error instead of silently failing.
 */
const { EventEmitter } = require('events');
let BeraChatBot;
try { ({ BeraChatBot } = require('@beratech/berachat-sdk')); }
catch { ({ BeraChatBot } = require('../berachat-sdk')); }

const jidUser = (id) => `${id}@berachat`;
const jidGroup = (id) => `${id}@g.berachat`;
function parseJid(jid) {
  const s = String(jid || '');
  if (s === 'status@broadcast') return { kind: 'status', id: null };
  const [id, domain] = s.split('@');
  if (domain === 'g.berachat' || domain === 'g.us') return { kind: 'group', id };
  if (domain === 'channel.berachat' || domain === 'newsletter') return { kind: 'channel', id };
  if (domain === 'berachat' || domain === 's.whatsapp.net' || domain === 'lid') return { kind: 'user', id };
  return { kind: 'chat', id: s }; // raw BeraChat chat id
}
const notOnBeraChat = (name) => async () => {
  throw new Error(`${name} is not available on BeraChat (WhatsApp-only). See BERACHAT.md migration guide.`);
};

function toBaileysMessage(bot, m, chatType) {
  const isGroup = chatType === 'group' || chatType === 'channel';
  const message = {};
  if (m.type === 'text') message.conversation = m.body || '';
  else if (m.type === 'image') message.imageMessage = { url: m.mediaUrl, caption: m.body || '' };
  else if (m.type === 'audio') message.audioMessage = { url: m.mediaUrl, ptt: true };
  else if (m.type === 'video') message.videoMessage = { url: m.mediaUrl, caption: m.body || '' };
  if (m.replyToId) {
    message.extendedTextMessage = {
      text: m.body || '',
      contextInfo: { stanzaId: m.replyToId },
    };
  }
  return {
    key: {
      remoteJid: isGroup ? jidGroup(m.chatId) : jidUser(m.senderId),
      fromMe: !!(bot.me && m.senderId === bot.me.id),
      id: m.id,
      ...(isGroup ? { participant: jidUser(m.senderId) } : {}),
      // BeraChat extras (ignored by Baileys-shaped code):
      chatId: m.chatId, senderId: m.senderId,
    },
    message,
    messageTimestamp: Math.floor(new Date(m.createdAt).getTime() / 1000),
    pushName: m.senderName || undefined,
    berachat: m,
  };
}

function makeWASocket(options = {}) {
  const token = options.token || options.auth?.token || options.auth?.creds?.token ||
    process.env.BERACHAT_BOT_TOKEN;
  if (!token) {
    throw new Error('baileys-compat: bot token required — pass { auth: { token } } or set BERACHAT_BOT_TOKEN. No QR pairing on BeraChat.');
  }
  const bot = new BeraChatBot({ token, serverUrl: options.serverUrl });
  const ev = new EventEmitter();
  const chatTypeCache = new Map();

  const sock = {
    ev,
    bot, // escape hatch: full BeraChat SDK
    user: null,
    ws: null,

    async sendMessage(jid, content = {}, opts = {}) {
      const target = parseJid(jid);
      if (target.kind === 'status') {
        const text = content.text || content.caption || '';
        const st = await bot.postStatus(text, content.backgroundColor);
        return { key: { remoteJid: jid, fromMe: true, id: st.status?.id || st.id }, status: 2 };
      }
      const to = target.kind === 'user' ? { userId: target.id } : { chatId: target.id };
      const replyToId = opts.quoted?.key?.id || content.quoted?.key?.id;
      let sent;
      if (content.react) {
        await bot.react(content.react.key.id, content.react.text);
        return { key: { remoteJid: jid, fromMe: true, id: content.react.key.id } };
      } else if (content.delete) {
        await bot.deleteMessage(content.delete.id);
        return { key: { remoteJid: jid, fromMe: true, id: content.delete.id } };
      } else if (content.edit) {
        sent = await bot.editMessage(content.edit.id, content.text || '');
      } else if (content.image) {
        const mediaUrl = typeof content.image === 'string' ? content.image
          : content.image.url || await bot.upload(content.image, 'image/jpeg');
        sent = await bot.sendImage(to, mediaUrl, content.caption, { replyToId });
      } else if (content.video) {
        const mediaUrl = typeof content.video === 'string' ? content.video
          : content.video.url || await bot.upload(content.video, 'video/mp4');
        sent = await bot.send(to, { type: 'video', mediaUrl, text: content.caption, replyToId });
      } else if (content.audio) {
        const mediaUrl = typeof content.audio === 'string' ? content.audio
          : content.audio.url || await bot.upload(content.audio, 'audio/ogg');
        sent = await bot.sendAudio(to, mediaUrl, { replyToId });
      } else if (content.document) {
        throw new Error('sendMessage document: BeraChat media is image/audio/video — send as image or link text.');
      } else {
        sent = await bot.sendText(to, content.text || '', { replyToId });
      }
      return toBaileysMessage(bot, sent, chatTypeCache.get(sent.chatId));
    },

    async groupMetadata(jid) {
      const { id } = parseJid(jid);
      const chat = await bot.groupMetadata(id);
      chatTypeCache.set(chat.id, chat.type);
      return {
        id: jidGroup(chat.id), subject: chat.name, desc: chat.description || '',
        owner: chat.ownerId ? jidUser(chat.ownerId) : undefined,
        creation: Math.floor(new Date(chat.createdAt).getTime() / 1000),
        participants: (chat.members || []).map((m) => ({
          id: jidUser(m.id), admin: m.role === 'owner' ? 'superadmin' : m.role === 'admin' ? 'admin' : null,
          name: m.name, username: m.username,
        })),
        berachat: chat,
      };
    },
    async groupCreate(subject, participants = []) {
      const memberIds = participants.map((p) => parseJid(p).id);
      const chat = await bot.createGroup(subject, memberIds);
      chatTypeCache.set(chat.id, 'group');
      return { id: jidGroup(chat.id), subject: chat.name, participants: [], berachat: chat };
    },
    async groupParticipantsUpdate(jid, participants, action) {
      const { id } = parseJid(jid);
      const map = { add: 'add', remove: 'remove', promote: 'promote', demote: 'demote' };
      if (!map[action]) throw new Error(`groupParticipantsUpdate: unknown action ${action}`);
      const res = await bot.groupParticipants(id, map[action], participants.map((p) => parseJid(p).id));
      return res.results.map((r) => ({ status: r.status === 'not_found' ? '404' : '200', jid: jidUser(r.userId) }));
    },
    async groupUpdateSubject(jid, subject) { await bot.updateGroup(parseJid(jid).id, { name: subject }); },
    async groupUpdateDescription(jid, description) { await bot.updateGroup(parseJid(jid).id, { description }); },
    async groupLeave(jid) { await bot.leaveGroup(parseJid(jid).id); },
    async groupFetchAllParticipating() {
      const chats = await bot.chats();
      const out = {};
      for (const c of chats) if (c.type === 'group') out[jidGroup(c.id)] = { id: jidGroup(c.id), subject: c.name, participants: [] };
      return out;
    },

    async sendPresenceUpdate(type, jid) {
      if (!jid) return;
      const { id, kind } = parseJid(jid);
      const chatId = kind === 'user' ? null : id;
      if (chatId) await bot.typing(chatId, type === 'composing' || type === 'recording');
    },
    async readMessages(keys = []) {
      const chatIds = [...new Set(keys.map((k) => k.chatId).filter(Boolean))];
      for (const chatId of chatIds) await bot.markRead(chatId);
    },
    async onWhatsApp(...jids) {
      // BeraChat equivalent: is this user on BeraChat?
      const out = [];
      for (const jid of jids.flat()) {
        const { id } = parseJid(jid);
        const found = await bot.searchUsers(id).catch(() => []);
        const hit = found.find((u) => u.id === id || u.phone === id || u.username === id);
        out.push({ jid: hit ? jidUser(hit.id) : jid, exists: !!hit, berachat: hit || null });
      }
      return out;
    },
    async profilePictureUrl(jid) {
      const { id } = parseJid(jid);
      const found = await bot.searchUsers(id).catch(() => []);
      const hit = found.find((u) => u.id === id);
      return hit ? hit.photoUrl : undefined;
    },
    async fetchStatus(jid) {
      const { id } = parseJid(jid);
      const found = await bot.searchUsers(id).catch(() => []);
      const hit = found.find((u) => u.id === id);
      return hit ? { status: hit.about || '', setAt: hit.createdAt } : undefined;
    },
    async updateProfileName(name) { await bot.api('PATCH', '/api/me', { name }); },
    async updateProfileStatus(status) { await bot.api('PATCH', '/api/me', { about: status }); },
    async updateBlockStatus(jid, action) {
      const { id } = parseJid(jid);
      await bot.api('POST', `/api/users/${id}/block`, { blocked: action === 'block' });
    },
    async downloadMediaMessage(msg) {
      const url = msg?.message?.imageMessage?.url || msg?.message?.audioMessage?.url ||
        msg?.message?.videoMessage?.url || msg?.berachat?.mediaUrl;
      if (!url) throw new Error('downloadMediaMessage: no media url on message');
      const full = url.startsWith('http') ? url : bot.serverUrl + url;
      const res = await fetch(full);
      if (!res.ok) throw new Error(`downloadMediaMessage: HTTP ${res.status}`);
      return Buffer.from(await res.arrayBuffer());
    },
    async logout() { bot.close(); },
    end() { bot.close(); },

    // WhatsApp-only surface: fail loudly, never silently.
    requestPairingCode: notOnBeraChat('requestPairingCode (use a bot token)'),
    query: notOnBeraChat('query (raw WhatsApp stanza)'),
    rejectCall: notOnBeraChat('rejectCall (BeraChat calls are link-based)'),
    getBusinessProfile: notOnBeraChat('getBusinessProfile'),
    groupInviteCode: notOnBeraChat('groupInviteCode'),
    groupRevokeInvite: notOnBeraChat('groupRevokeInvite'),
    groupSettingUpdate: notOnBeraChat('groupSettingUpdate'),
    chatModify: notOnBeraChat('chatModify'),
    presenceSubscribe: notOnBeraChat('presenceSubscribe'),
    fetchPrivacySettings: notOnBeraChat('fetchPrivacySettings'),
    newsletterFollow: notOnBeraChat('newsletterFollow (use BeraChat channels)'),
  };

  bot.on('ready', (me) => {
    sock.user = { id: jidUser(me.id), name: me.name, username: me.username };
    ev.emit('connection.update', { connection: 'open', isNewLogin: true, berachat: me });
  });
  bot.on('close', ({ code }) => {
    ev.emit('connection.update', {
      connection: 'close',
      lastDisconnect: { error: new Error(`BeraChat socket closed (${code})`), date: new Date() },
    });
  });
  bot.on('message', async (m) => {
    let chatType = chatTypeCache.get(m.chatId);
    if (!chatType) {
      // Cheap classification: DM peers are users; ask server once per chat.
      try {
        const chats = await bot.chats();
        for (const c of chats) chatTypeCache.set(c.id, c.type);
        chatType = chatTypeCache.get(m.chatId);
      } catch { chatType = 'dm'; }
    }
    ev.emit('messages.upsert', { messages: [toBaileysMessage(bot, m, chatType)], type: 'notify' });
  });
  bot.on('edit', (d) => ev.emit('messages.update', [{ key: { id: d.message?.id, remoteJid: jidGroup(d.chatId), chatId: d.chatId }, update: { message: { conversation: d.message?.body || '' } } }]));
  bot.on('delete', (d) => ev.emit('messages.delete', { keys: [{ id: d.messageId, remoteJid: jidGroup(d.chatId), chatId: d.chatId }] }));
  bot.on('reaction', (d) => ev.emit('messages.reaction', [{ key: { id: d.messageId, chatId: d.chatId }, reaction: { text: d.reactions?.[d.reactions.length - 1]?.emoji || '' } }]));
  bot.on('group:participants', (d) => ev.emit('group-participants.update', {
    id: jidGroup(d.chatId), participants: (d.userIds || []).map(jidUser), action: d.action,
  }));
  bot.on('group:update', (d) => ev.emit('groups.update', [{ id: jidGroup(d.chatId), subject: d.chat?.name }]));
  bot.on('presence', (d) => ev.emit('presence.update', {
    id: jidUser(d.userId), presences: { [jidUser(d.userId)]: { lastKnownPresence: d.online ? 'available' : 'unavailable' } },
  }));

  // Connect immediately, like makeWASocket. Errors surface via connection.update.
  bot.connect().catch((err) => {
    ev.emit('connection.update', { connection: 'close', lastDisconnect: { error: err, date: new Date() } });
  });

  return sock;
}

module.exports = makeWASocket;
module.exports.default = makeWASocket;
module.exports.makeWASocket = makeWASocket;
module.exports.jidUser = jidUser;
module.exports.jidGroup = jidGroup;
module.exports.parseJid = parseJid;
