import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

export type Channel = "sim" | "whatsapp";
export type Status = "sending" | "sent" | "delivered" | "read" | "failed";
export type Chat = {
  id: string; name: string; channel: Channel; mode: "bot" | "you";
  stopped: number; done: number; step: string | null; last_in: number;
};
export type Message = {
  id: number; chat_id: string; who: "friend" | "bot" | "you";
  text: string; at: number; status: Status | null; error: string | null;
};

const RANK: Record<string, number> = { sending: 0, sent: 1, delivered: 2, read: 3 };

export function openStore(path: string) {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS chats (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, channel TEXT NOT NULL,
      mode TEXT NOT NULL DEFAULT 'bot', stopped INTEGER NOT NULL DEFAULT 0,
      done INTEGER NOT NULL DEFAULT 0, step TEXT, last_in INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
      who TEXT NOT NULL, text TEXT NOT NULL, at INTEGER NOT NULL,
      status TEXT, error TEXT, wa_id TEXT UNIQUE
    );
    CREATE INDEX IF NOT EXISTS messages_by_chat ON messages(chat_id, id);
  `);

  const COLS = "id, chat_id, who, text, at, status, error";
  return {
    close: () => db.close(),
    get(key: string): string | undefined {
      return (db.prepare("SELECT value FROM settings WHERE key = ?").get(key) as { value: string } | undefined)?.value;
    },
    set(key: string, value: string) {
      db.prepare("INSERT INTO settings VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, value);
    },
    unset: (key: string) => void db.prepare("DELETE FROM settings WHERE key = ?").run(key),
    chats: () => db.prepare("SELECT * FROM chats ORDER BY last_in DESC, rowid DESC").all() as unknown as Chat[],
    chat: (id: string) => db.prepare("SELECT * FROM chats WHERE id = ?").get(id) as unknown as Chat | undefined,
    addChat(id: string, name: string, channel: Channel) {
      db.prepare("INSERT OR IGNORE INTO chats (id, name, channel) VALUES (?, ?, ?)").run(id, name, channel);
    },
    updateChat(id: string, patch: Partial<Omit<Chat, "id">>) {
      const keys = Object.keys(patch) as (keyof typeof patch)[];
      db.prepare(`UPDATE chats SET ${keys.map((k) => `${k} = ?`).join(", ")} WHERE id = ?`).run(...keys.map((k) => patch[k] ?? null), id);
    },
    deleteChat: (id: string) => void db.prepare("DELETE FROM chats WHERE id = ?").run(id),
    clearMessages: (id: string) => void db.prepare("DELETE FROM messages WHERE chat_id = ?").run(id),
    messages: (id: string) =>
      db.prepare(`SELECT * FROM (SELECT ${COLS} FROM messages WHERE chat_id = ? ORDER BY id DESC LIMIT 200) ORDER BY id`).all(id) as unknown as Message[],
    /** Returns null when WhatsApp has already delivered this message. */
    addMessage(chatId: string, who: Message["who"], text: string, status: Status | null, waId: string | null = null): number | null {
      const r = db.prepare("INSERT OR IGNORE INTO messages (chat_id, who, text, at, status, wa_id) VALUES (?, ?, ?, ?, ?, ?)")
        .run(chatId, who, text, Date.now(), status, waId);
      return r.changes ? Number(r.lastInsertRowid) : null;
    },
    markSent(id: number, waId: string | null) {
      db.prepare("UPDATE messages SET status = 'sent', wa_id = ? WHERE id = ?").run(waId, id);
    },
    markFailed(id: number, error: string) {
      db.prepare("UPDATE messages SET status = 'failed', error = ? WHERE id = ?").run(error, id);
    },
    /** Receipts can arrive out of order, so a status only ever moves forward. */
    receipt(waId: string, status: string, error: string | null) {
      const m = db.prepare("SELECT status FROM messages WHERE wa_id = ? AND who != 'friend'").get(waId) as { status: string } | undefined;
      if (!m) return;
      if (status === "failed" || (status in RANK && RANK[status] > (RANK[m.status] ?? 99)))
        db.prepare("UPDATE messages SET status = ?, error = ? WHERE wa_id = ?").run(status, error, waId);
    },
  };
}
export type Store = ReturnType<typeof openStore>;
