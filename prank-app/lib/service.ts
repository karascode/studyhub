import { randomUUID } from "node:crypto";
import { isStart, isStop, STOP_CONFIRM, takeTurn } from "./bot.ts";
import { defaultScript, validateScript, type Script } from "./script.ts";
import type { Chat, Store } from "./store.ts";
import type { Incoming, Receipt } from "./whatsapp.ts";

const WINDOW = 24 * 60 * 60 * 1000;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class UserError extends Error {
  status: number;
  constructor(message: string, status = 400) { super(message); this.status = status; }
}

export type Send = (to: string, text: string) => Promise<string | null>;

export function createService(store: Store, opts: { send: Send | null; missing?: string[]; delay: number }) {
  const listeners = new Set<() => void>();
  const typing = new Set<string>();
  const queues = new Map<string, Promise<void>>();
  const changed = () => listeners.forEach((l) => l());

  const script = (): Script => { const s = store.get("script"); return s ? JSON.parse(s) : defaultScript; };
  const you = () => store.get("you") || "a friend";
  const windowOpen = (c: Chat) => c.channel === "sim" || Date.now() - c.last_in < WINDOW;
  const find = (id: string) => {
    const c = store.chat(id);
    if (!c) throw new UserError("That chat no longer exists.", 404);
    return c;
  };
  const text = (v: unknown, max: number, empty: string) => {
    const s = typeof v === "string" ? v.trim() : "";
    if (!s) throw new UserError(empty);
    if (s.length > max) throw new UserError(`Keep it under ${max} characters.`);
    return s;
  };

  /** Turns run one at a time per chat so replies stay in order. */
  function enqueue(id: string, job: () => Promise<void>) {
    const run = (queues.get(id) ?? Promise.resolve()).then(job).catch((e) => console.error("Chat job failed:", e));
    queues.set(id, run);
    run.then(() => { if (queues.get(id) === run) queues.delete(id); });
    return run;
  }

  async function deliver(chat: Chat, who: "bot" | "you", body: string) {
    const id = store.addMessage(chat.id, who, body, "sending")!;
    changed();
    try {
      if (chat.channel === "sim") store.markSent(id, null);
      else if (opts.send) store.markSent(id, await opts.send(chat.id, body));
      else throw new Error("WhatsApp isn't connected.");
    } catch (e) {
      store.markFailed(id, e instanceof Error ? e.message : "Couldn't send.");
    }
    changed();
  }

  /** The bot may speak only if nobody took over and the friend hasn't quit. */
  const botMaySpeak = (id: string) => {
    const c = store.chat(id);
    return c && c.mode === "bot" && !c.stopped && windowOpen(c) ? c : null;
  };

  async function botTurn(id: string, input: string) {
    let chat = botMaySpeak(id);
    if (!chat || chat.done) return;
    try {
      typing.add(id); changed();
      await sleep(opts.delay);
      chat = botMaySpeak(id);
      if (!chat || chat.done) return;
      const turn = takeTurn(script(), chat.step, input, { name: chat.name, you: you() });
      store.updateChat(id, { step: turn.step, done: turn.done ? 1 : 0 });
      for (const [i, reply] of turn.replies.entries()) {
        if (i) { typing.add(id); changed(); await sleep(opts.delay * 2); }
        chat = botMaySpeak(id);
        if (!chat) return;
        typing.delete(id);
        await deliver(chat, "bot", reply);
      }
    } finally {
      typing.delete(id); changed();
    }
  }

  function receive(id: string, body: string, waId: string | null = null) {
    if (store.addMessage(id, "friend", body, null, waId) === null) return;
    store.updateChat(id, { last_in: Date.now() });
    if (isStop(body)) {
      const already = find(id).stopped;
      store.updateChat(id, { stopped: 1 });
      if (!already) enqueue(id, () => deliver(find(id), "bot", STOP_CONFIRM));
    } else {
      if (isStart(body)) store.updateChat(id, { stopped: 0, done: 0, step: null, mode: "bot" });
      enqueue(id, () => botTurn(id, body));
    }
    changed();
  }

  return {
    onChange(fn: () => void) { listeners.add(fn); return () => void listeners.delete(fn); },
    idle: async () => { while (queues.size) await Promise.all(queues.values()); },
    state: () => ({
      you: store.get("you") ?? "",
      whatsapp: { connected: !!opts.send, missing: opts.missing ?? [] },
      script: script(),
      chats: store.chats().map((c) => ({
        ...c, stopped: !!c.stopped, done: !!c.done, windowOpen: windowOpen(c), typing: typing.has(c.id), messages: store.messages(c.id),
      })),
    }),
    addSim(name: unknown) {
      const id = `sim-${randomUUID()}`;
      store.addChat(id, text(name, 40, "Enter a name."), "sim");
      changed();
      return { id };
    },
    simMessage(id: string, body: unknown) {
      if (find(id).channel !== "sim") throw new UserError("You can only type as the friend in a test chat.");
      receive(id, text(body, 2000, "Write a message first."));
    },
    async send(id: string, body: unknown) {
      const c = find(id), t = text(body, 2000, "Write a message first.");
      if (c.stopped) throw new UserError(`${c.name} replied STOP, so you can't message them.`);
      if (!windowOpen(c)) throw new UserError(`It's been over 24 hours since ${c.name} wrote. You can reply once they message again.`);
      if (c.mode !== "you") throw new UserError("Take over the chat before you type.");
      await deliver(c, "you", t);
    },
    setMode(id: string, mode: unknown) {
      if (mode !== "bot" && mode !== "you") throw new UserError("Unknown mode.");
      find(id);
      store.updateChat(id, { mode });
      changed();
    },
    async reveal(id: string) {
      const c = find(id);
      if (c.stopped) throw new UserError(`${c.name} replied STOP, so you can't message them.`);
      if (!windowOpen(c)) throw new UserError(`It's been over 24 hours since ${c.name} wrote. You can reply once they message again.`);
      store.updateChat(id, { done: 1 });
      const reveal = script().reveal.replaceAll("{you}", you()).replaceAll("{name}", c.name);
      await deliver(c, "you", reveal);
    },
    restart(id: string) {
      if (find(id).channel !== "sim") throw new UserError("Only test chats can be restarted.");
      store.clearMessages(id);
      store.updateChat(id, { mode: "bot", stopped: 0, done: 0, step: null });
      changed();
    },
    remove(id: string) {
      const c = find(id);
      // Deleting the record would forget the opt-out and let messages through again.
      if (c.channel === "whatsapp" && c.stopped) throw new UserError(`Keep this chat so Coo remembers that ${c.name} replied STOP.`);
      store.deleteChat(id);
      changed();
    },
    saveScript(value: unknown) {
      const problem = validateScript(value);
      if (problem) throw new UserError(problem);
      store.set("script", JSON.stringify(value));
      changed();
    },
    resetScript() { store.unset("script"); changed(); },
    saveYou(name: unknown) { store.set("you", text(name, 40, "Enter your name.")); changed(); },
    fromWhatsApp(e: { messages: Incoming[]; receipts: Receipt[] }) {
      for (const m of e.messages) {
        store.addChat(m.from, m.name.slice(0, 40), "whatsapp");
        receive(m.from, m.text.slice(0, 4096), m.id);
      }
      for (const r of e.receipts) store.receipt(r.id, r.status, r.error);
      changed();
    },
  };
}
export type Service = ReturnType<typeof createService>;
