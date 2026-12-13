import { EventEmitter } from 'events';
export interface BotProfile { id: string; username: string; name: string; isBot: true; ownerId: string | null; webhookUrl: string | null; }
export interface Message { id: string; chatId: string; senderId: string; type: string; body: string | null; mediaUrl: string | null; replyToId: string | null; createdAt: string; }
export type Target = string | { chatId?: string; userId?: string; username?: string; phone?: string };
export class BeraChatError extends Error { status: number; }
export class BeraChatBot extends EventEmitter {
  constructor(opts: { token: string; serverUrl?: string; reconnect?: boolean });
  me: BotProfile | null;
  connect(): Promise<BotProfile>;
  close(): void;
  api(method: string, pathName: string, body?: unknown): Promise<any>;
  send(target: Target, payload?: Record<string, unknown>): Promise<Message>;
  sendText(target: Target, text: string, opts?: Record<string, unknown>): Promise<Message>;
  sendImage(target: Target, mediaUrl: string, caption?: string, opts?: Record<string, unknown>): Promise<Message>;
  sendAudio(target: Target, mediaUrl: string, opts?: Record<string, unknown>): Promise<Message>;
  reply(message: Message, text: string): Promise<Message>;
  upload(buffer: Buffer | Uint8Array, contentType?: string): Promise<string>;
  chats(): Promise<any[]>;
  createGroup(name: string, memberIds?: string[], description?: string): Promise<any>;
  groupMetadata(chatId: string): Promise<any>;
  updateGroup(chatId: string, fields: { name?: string; description?: string }): Promise<any>;
  groupParticipants(chatId: string, action: 'add' | 'remove' | 'promote' | 'demote', userIds: string[]): Promise<any>;
  leaveGroup(chatId: string): Promise<any>;
  react(messageId: string, emoji: string): Promise<any>;
  editMessage(messageId: string, text: string): Promise<Message>;
  deleteMessage(messageId: string): Promise<any>;
  history(chatId: string, limit?: number): Promise<Message[]>;
  typing(chatId: string, on?: boolean): Promise<any>;
  markRead(chatId: string): Promise<any>;
  searchUsers(q: string): Promise<any[]>;
  postStatus(text: string, bg?: string): Promise<any>;
}
export function verifyWebhookSignature(rawBody: string | Buffer, signatureHeader: string, webhookSecret: string): boolean;
export const DEFAULT_SERVER: string;
export default BeraChatBot;
