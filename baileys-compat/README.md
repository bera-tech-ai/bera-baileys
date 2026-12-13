# BeraChat Bots — SDK + Baileys-compat

Build bots for **BeraChat** (by BERA TECH). A bot is a real BeraChat account
with a **token** instead of a password. No QR pairing, no session death,
no 515/440 reconnect loops.

Two packages live in this repo:

| Package | For |
|---|---|
| [`@beratech/berachat-sdk`](berachat-sdk/) | New bots — clean, simple API |
| [`@beratech/baileys-compat`](baileys-compat/) | Existing Baileys bots — same `makeWASocket` API, one import swap |

## 1. Create a bot and get a token

**In the app:** BeraChat → Settings → Bots → Create bot → name it
(username must end with `bot`, e.g. `beraai_bot`) → copy the token.
The token is shown **once**. Treat it like a password.

**Via API** (with your normal BeraChat login token):

```bash
curl -X POST $SERVER/api/bots -H "Authorization: Bearer <your-login-token>" \
  -H 'Content-Type: application/json' \
  -d '{"username":"mybot_bot","name":"My Bot","about":"Does things"}'
# -> { "bot": {...}, "token": "bcb_...", "webhookSecret": "..." }
```

Manage bots: `GET /api/bots`, `PATCH /api/bots/:id` (name/about/photo/webhookUrl),
`POST /api/bots/:id/rotate-token`, `DELETE /api/bots/:id` (revoke token).

## 2. New bot with the SDK

```js
const { BeraChatBot } = require('@beratech/berachat-sdk');
const bot = new BeraChatBot({ token: process.env.BERACHAT_BOT_TOKEN });

bot.on('ready', (me) => console.log('Online as', me.name));
bot.on('message', async (msg) => {
  if (msg.body === '.ping') await bot.reply(msg, 'pong 🏓');
});
await bot.connect();
```

Send anywhere: `bot.sendText({ username: 'bera' }, 'hi')`,
`bot.sendText({ phone: '2547...' }, 'hi')`, `bot.sendImage(chatId, mediaUrl, caption)`.
Groups: `createGroup`, `groupMetadata`, `groupParticipants(chatId, 'add'|'remove'|'promote'|'demote', ids)`.
Also: `react`, `editMessage`, `deleteMessage`, `history`, `typing`, `markRead`,
`upload(buffer, 'image/jpeg')`, `postStatus`, `searchUsers`.

Events: `ready`, `message`, `message:sent`, `edit`, `delete`, `reaction`,
`read`, `delivered`, `typing`, `presence`, `group:participants`, `group:update`, `close`.

## 3. Existing Baileys bot? One import swap

```js
// before
const { default: makeWASocket, useMultiFileAuthState } = require('bera-baileys');
const { state } = await useMultiFileAuthState('auth');
const sock = makeWASocket({ auth: state });   // + QR scan

// after — same bot, BeraChat network
const { default: makeWASocket } = require('@beratech/baileys-compat');
const sock = makeWASocket({ auth: { token: process.env.BERACHAT_BOT_TOKEN } });
```

Everything else stays: `sock.ev.on('messages.upsert', ...)`,
`sock.ev.on('connection.update', ...)`, `sock.sendMessage(jid, { text })`,
`{ image: { url }, caption }`, `{ react: { key, text } }`, `{ delete: key }`,
`{ edit: key, text }`, quoted replies, `groupMetadata`, `groupCreate`,
`groupParticipantsUpdate`, `groupUpdateSubject/Description`, `groupLeave`,
`groupFetchAllParticipating`, `sendPresenceUpdate`, `readMessages`,
`onWhatsApp` (= "is this user on BeraChat?"), `profilePictureUrl`,
`fetchStatus`, `updateProfileName/Status`, `updateBlockStatus`,
`downloadMediaMessage`, status via `sendMessage('status@broadcast', { text })`.

### JIDs on BeraChat

| Chat | JID |
|---|---|
| DM | `<userId>@berachat` |
| Group | `<chatId>@g.berachat` |
| Channel | `<chatId>@channel.berachat` |
| Status | `status@broadcast` |

Raw BeraChat ids work anywhere a JID does. Incoming `m.key` also carries
`chatId` and `senderId` extras. Message text is in
`m.message.conversation` / `m.message.extendedTextMessage.text`, as usual.

### Honest limits (WhatsApp-only surface)

These throw a clear error instead of silently failing:
`requestPairingCode` (token replaces pairing), `query` (raw stanza),
`rejectCall` (BeraChat calls are link-based), `getBusinessProfile`,
`groupInviteCode/RevokeInvite`, `groupSettingUpdate`, `chatModify`,
`presenceSubscribe`, `fetchPrivacySettings`, newsletter methods
(use BeraChat channels), document messages (image/audio/video only),
view-once recovery and anti-delete beyond server rules.
Buttons/lists from bera-baileys do not exist on BeraChat yet — send text menus.

## 4. Webhooks instead of WebSocket

Set `webhookUrl` when creating/patching the bot (public https). Every message
to the bot is POSTed as `{ event: 'message', botId, chatId, chatType, message, sender }`
with header `X-BeraChat-Signature: sha256=<hmac>` signed with your webhook secret:

```js
const { verifyWebhookSignature } = require('@beratech/berachat-sdk');
if (!verifyWebhookSignature(rawBody, req.headers['x-berachat-signature'], process.env.WEBHOOK_SECRET)) {
  return res.status(401).end();
}
```

## 5. Bot API reference (REST)

Auth for all bot endpoints: `Authorization: Bearer bcb_...`
A bot token also works on the normal user API (chats, groups, upload, status,
broadcasts) and on the WebSocket (`/ws?token=bcb_...`), because a bot is a user.

| Endpoint | What |
|---|---|
| `GET /api/bot/me` | Bot profile |
| `POST /api/bot/send` | `{chatId}` or `{userId}`/`{username}`/`{phone}` + `text` or `type`+`mediaUrl`, `replyToId` |
| `GET /api/bot/chats` | Chats the bot is in |
| `POST /api/bot/groups` | Create group `{name, memberIds}` |
| `GET/PATCH /api/bot/groups/:id` | Metadata / rename / description (admin) |
| `POST /api/bot/groups/:id/participants` | `{action: add\|remove\|promote\|demote, userIds}` (admin) |
| `POST /api/bot/groups/:id/leave` | Leave group |
| `POST /api/bot/typing` / `POST /api/bot/read` | Typing indicator / read ticks |

Rules: bot username must end with `bot`; bots cannot create bots or
password-login; blocked users cannot DM the bot and vice versa.

## 6. Linking Bera AI (the first bot)

1. Create bot `beraai_bot` ("Bera AI") in Settings → Bots, copy token.
2. In the bot code swap the Baileys import for `@beratech/baileys-compat`
   and set `BERACHAT_BOT_TOKEN` in env.
3. Deploy (e.g. BeraHost). It connects to BeraChat — no QR.
4. Users find @beraai_bot in search, add it to groups, commands work.

The same codebase can run on WhatsApp (bera-baileys) and BeraChat
(baileys-compat) as two deployments.
