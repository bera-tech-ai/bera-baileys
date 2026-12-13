'use strict';
/**
 * @beratech/berachat-sdk — official BeraChat Bot SDK.
 *
 * A bot is a real BeraChat account with a token (bcb_...) instead of a
 * password. Create one in the BeraChat app (Settings -> Bots) or via
 * POST /api/bots, then:
 *
 *   const { BeraChatBot } = require('@beratech/berachat-sdk');
 *   const bot = new BeraChatBot({ token: process.env.BERACHAT_BOT_TOKEN });
 *   bot.on('message', async (msg) => {
 *     if (msg.body === '.ping') await bot.sendText(msg.chatId, 'pong');
 *   });
 *   await bot.connect();
 *
 * Events: 'ready' (bot profile), 'message' (message + sender + chatId),
 * 'typing', 'read', 'presence', 'reaction', 'edit', 'delete',
 * 'group:participants', 'group:update', 'close', 'error'.
 * Requires Node 20+ (global fetch + WebSocket). Zero dependencies.
 */
const { EventEmitter } = require('events');

const DEFAULT_SERVER = 'https://berahost-fbeiqtj7.manus.space/web/site-417bb0b41e6a14';

class BeraChatError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

class BeraChatBot extends EventEmitter {
  constructor({ token, serverUrl = process.env.BERACHAT_SERVER_URL || DEFAULT_SERVER, reconnect = true, pollFallbackMs = 3000 } = {}) {
    super();
    if (!token) throw new Error('BeraChatBot: token is required (bcb_...)');
    this.token = token;
    this.serverUrl = String(serverUrl).replace(/\/+$/, '');
    this.reconnect = reconnect;
    this.me = null;
    this.ws = null;
    this._closed = false;
    this._reconnectDelay = 1000;
    this.pollFallbackMs = pollFallbackMs;
    this._pollTimer = null;
    this._seenIds = new Set();
    this._since = new Date().toISOString();
    this._wsOpen = false;
  }

  async api(method, pathName, body) {
    const res = await fetch(this.serverUrl + pathName, {
      method,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${this.token}`, 'Accept-Encoding': 'identity' }, // proxy mangles gzip
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new BeraChatError(res.status, data.error || `HTTP ${res.status}`);
    return data;
  }

  /** Verify token, open the event WebSocket. Resolves with bot profile. */
  async connect() {
    const { bot } = await this.api('GET', '/api/bot/me');
    this.me = bot;
    this._openSocket();
    // If the socket cannot open (some proxies drop WS upgrades), poll
    // /api/bot/updates instead so the bot still receives messages.
    if (this.pollFallbackMs > 0) {
      setTimeout(() => { if (!this._wsOpen && !this._closed) this._startPolling(); }, 5000).unref?.();
    }
    return bot;
  }

  _startPolling() {
    if (this._pollTimer) return;
    this.emit('polling', { intervalMs: this.pollFallbackMs });
    if (!this._readyEmitted) { this._readyEmitted = true; this.emit('ready', this.me); }
    const tick = async () => {
      if (this._closed) return;
      try {
        const data = await this.api('GET', `/api/bot/updates?since=${encodeURIComponent(this._since)}`);
        for (const m of data.messages || []) {
          if (this._seenIds.has(m.id)) continue;
          this._seenIds.add(m.id);
          if (this._seenIds.size > 2000) this._seenIds = new Set([...this._seenIds].slice(-1000));
          this._dispatch({ type: 'message:new', chatId: m.chatId, message: m });
        }
        if (data.nextSince) this._since = data.nextSince;
      } catch (err) { if (this.listenerCount('error')) this.emit('error', err); }
    };
    tick();
    this._pollTimer = setInterval(tick, this.pollFallbackMs);
    this._pollTimer.unref?.();
  }

  _openSocket() {
    const wsUrl = this.serverUrl.replace(/^http/, 'ws') + '/ws?token=' + encodeURIComponent(this.token);
    const ws = new WebSocket(wsUrl);
    this.ws = ws;
    ws.addEventListener('open', () => {
      this._wsOpen = true;
      this._reconnectDelay = 1000;
      if (!this._readyEmitted) { this._readyEmitted = true; this.emit('ready', this.me); }
    });
    ws.addEventListener('message', (ev) => {
      let data;
      try { data = JSON.parse(String(ev.data)); } catch { return; }
      this._dispatch(data);
    });
    ws.addEventListener('close', (ev) => {
      this.emit('close', { code: ev.code, reason: ev.reason || '' });
      if (!this._closed && this.reconnect && ev.code !== 4401) {
        setTimeout(() => this._openSocket(), this._reconnectDelay);
        this._reconnectDelay = Math.min(this._reconnectDelay * 2, 30000);
      }
    });
    ws.addEventListener('error', (err) => { if (this.listenerCount('error')) this.emit('error', err); });
  }

  _dispatch(data) {
    switch (data.type) {
      case 'message:new': {
        const m = data.message || {};
        if (m.id && this._seenIds.has(m.id)) break;
        if (m.id) this._seenIds.add(m.id);
        if (this.me && m.senderId === this.me.id) { this.emit('message:sent', m); break; }
        this.emit('message', { ...m, chatId: data.chatId || m.chatId });
        break;
      }
      case 'message:edit': this.emit('edit', data); break;
      case 'message:delete': this.emit('delete', data); break;
      case 'message:react': this.emit('reaction', data); break;
      case 'message:read': this.emit('read', data); break;
      case 'message:delivered': this.emit('delivered', data); break;
      case 'typing': this.emit('typing', data); break;
      case 'presence': this.emit('presence', data); break;
      case 'group:participants': this.emit('group:participants', data); break;
      case 'group:update': this.emit('group:update', data); break;
      default: this.emit('raw', data);
    }
  }

  close() {
    this._closed = true;
    if (this._pollTimer) clearInterval(this._pollTimer);
    if (this.ws) try { this.ws.close(); } catch { /* already closed */ }
  }

  /* ---- sending ---- */
  /** target: chatId string, or {chatId}|{userId}|{username}|{phone} */
  async send(target, payload = {}) {
    const to = typeof target === 'string' ? { chatId: target } : target;
    const { message, chatId } = await this.api('POST', '/api/bot/send', { ...to, ...payload });
    return { ...message, chatId };
  }
  sendText(target, text, opts = {}) { return this.send(target, { type: 'text', text, ...opts }); }
  sendImage(target, mediaUrl, caption, opts = {}) {
    return this.send(target, { type: 'image', mediaUrl, text: caption || undefined, ...opts });
  }
  sendAudio(target, mediaUrl, opts = {}) { return this.send(target, { type: 'audio', mediaUrl, ...opts }); }
  reply(message, text) { return this.sendText(message.chatId, text, { replyToId: message.id }); }

  /** Upload media bytes; returns a mediaUrl usable in sendImage/sendAudio. */
  async upload(buffer, contentType = 'application/octet-stream') {
    const res = await fetch(this.serverUrl + '/api/upload', {
      method: 'POST',
      headers: { 'Content-Type': contentType, Authorization: `Bearer ${this.token}` },
      body: buffer,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new BeraChatError(res.status, data.error || `HTTP ${res.status}`);
    return data.mediaUrl || data.url;
  }

  /* ---- chats & groups ---- */
  async chats() { return (await this.api('GET', '/api/bot/chats')).chats; }
  async createGroup(name, memberIds = [], description) {
    return (await this.api('POST', '/api/bot/groups', { name, memberIds, description })).chat;
  }
  async groupMetadata(chatId) { return (await this.api('GET', `/api/bot/groups/${chatId}`)).chat; }
  async updateGroup(chatId, fields) { return (await this.api('PATCH', `/api/bot/groups/${chatId}`, fields)).chat; }
  async groupParticipants(chatId, action, userIds) {
    return this.api('POST', `/api/bot/groups/${chatId}/participants`, { action, userIds });
  }
  async leaveGroup(chatId) { return this.api('POST', `/api/bot/groups/${chatId}/leave`, {}); }

  /* ---- message ops (normal user surface, bot token works) ---- */
  async react(messageId, emoji) { return this.api('POST', `/api/messages/${messageId}/react`, { emoji }); }
  async editMessage(messageId, text) { return (await this.api('PATCH', `/api/messages/${messageId}`, { body: text })).message; }
  async deleteMessage(messageId) { return this.api('DELETE', `/api/messages/${messageId}`); }
  async history(chatId, limit = 50) {
    return (await this.api('GET', `/api/chats/${chatId}/messages?limit=${limit}`)).messages;
  }
  async typing(chatId, on = true) { return this.api('POST', '/api/bot/typing', { chatId, typing: on }); }
  async markRead(chatId) { return this.api('POST', '/api/bot/read', { chatId }); }
  async searchUsers(q) { return (await this.api('GET', `/api/users/search?q=${encodeURIComponent(q)}`)).users; }
  async postStatus(text, bg) { return this.api('POST', '/api/status', { type: 'text', text, bg }); }
}

/** Verify a webhook delivery signature (X-BeraChat-Signature: sha256=...). */
function verifyWebhookSignature(rawBody, signatureHeader, webhookSecret) {
  const crypto = require('crypto');
  if (!signatureHeader || !webhookSecret) return false;
  const expected = 'sha256=' + crypto.createHmac('sha256', webhookSecret)
    .update(typeof rawBody === 'string' ? rawBody : Buffer.from(rawBody)).digest('hex');
  const a = Buffer.from(String(signatureHeader));
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

module.exports = { BeraChatBot, BeraChatError, verifyWebhookSignature, DEFAULT_SERVER };
module.exports.default = BeraChatBot;
