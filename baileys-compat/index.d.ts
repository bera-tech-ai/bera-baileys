export interface WAMessageKey { remoteJid: string; fromMe: boolean; id: string; participant?: string; chatId?: string; senderId?: string; }
export interface WAMessage { key: WAMessageKey; message: Record<string, any>; messageTimestamp: number; pushName?: string; }
export interface BeraSocket {
  ev: NodeJS.EventEmitter;
  user: { id: string; name: string; username: string } | null;
  bot: any;
  sendMessage(jid: string, content: Record<string, any>, opts?: Record<string, any>): Promise<WAMessage>;
  groupMetadata(jid: string): Promise<any>;
  groupCreate(subject: string, participants?: string[]): Promise<any>;
  groupParticipantsUpdate(jid: string, participants: string[], action: string): Promise<any[]>;
  groupUpdateSubject(jid: string, subject: string): Promise<void>;
  groupUpdateDescription(jid: string, description: string): Promise<void>;
  groupLeave(jid: string): Promise<void>;
  groupFetchAllParticipating(): Promise<Record<string, any>>;
  sendPresenceUpdate(type: string, jid?: string): Promise<void>;
  readMessages(keys: WAMessageKey[]): Promise<void>;
  onWhatsApp(...jids: string[]): Promise<any[]>;
  downloadMediaMessage(msg: WAMessage): Promise<Buffer>;
  logout(): Promise<void>;
  end(): void;
}
declare function makeWASocket(options?: { token?: string; serverUrl?: string; auth?: { token?: string } }): BeraSocket;
export default makeWASocket;
export { makeWASocket };
