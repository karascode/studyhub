import test from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import type { AddressInfo } from "node:net";
import { openStore } from "../lib/store.ts";
import { createService } from "../lib/service.ts";
import { dashboard, webhook } from "../lib/http.ts";
import { defaultScript, validateScript } from "../lib/script.ts";
import { STOP_CONFIRM, STOP_NOTE } from "../lib/bot.ts";

const config = { token: "t", phoneNumberId: "PN", appSecret: "secret", verifyToken: "verify", graphVersion: "v23.0" };

function setup(delay = 0) {
  const store = openStore(":memory:");
  const sent: string[] = [];
  const service = createService(store, { delay, send: async (_to, t) => { sent.push(t); return `out-${sent.length}`; } });
  const chat = (id: string) => service.state().chats.find((c) => c.id === id)!;
  const incoming = (text: string, id: string) => service.fromWhatsApp({ messages: [{ from: "1555", name: "Sam", id, text }], receipts: [] });
  return { store, service, sent, chat, incoming };
}

test("the default script is valid and every step is reachable", () => {
  assert.equal(validateScript(defaultScript), null);
  const seen = new Set([defaultScript.start]);
  for (const id of seen) for (const o of defaultScript.steps.find((s) => s.id === id)!.options) seen.add(o.to);
  assert.equal(seen.size, defaultScript.steps.length);
});

test("a full run ends with the reveal", async () => {
  const { service, chat } = setup();
  service.saveYou("Robin");
  const { id } = service.addSim("Sam");
  for (const t of ["hi", "1", "let him drive!", "banana", "2"]) { service.simMessage(id, t); await service.idle(); }
  const bot = chat(id).messages.filter((m) => m.who === "bot").map((m) => m.text);
  assert.match(bot[0], /Hello Sam/);
  assert.ok(bot[0].endsWith(STOP_NOTE));
  assert.match(bot[1], /driving the bus/);
  assert.match(bot[2], /Gerald/);
  assert.match(bot[3], /could not read that/);
  assert.match(bot[4], /manager is also a pigeon/);
  assert.match(bot[5], /pranked by Robin/);
  assert.equal(chat(id).done, true);
});

test("STOP silences both the bot and you, even mid-reply", async () => {
  const { service, chat, sent, incoming } = setup(20);
  incoming("hi", "a"); incoming("Stop.", "b");
  await service.idle();
  assert.deepEqual(sent, [STOP_CONFIRM]);
  service.setMode("1555", "you");
  await assert.rejects(service.send("1555", "hey"), /replied STOP/);
  await assert.rejects(service.reveal("1555"), /replied STOP/);
  assert.throws(() => service.remove("1555"), /remembers/);
  incoming("start", "c");
  await service.idle();
  assert.equal(chat("1555").stopped, false);
  assert.match(sent.at(-1)!, /Hello Sam/);
});

test("taking over stops a pending bot reply", async () => {
  const { service, chat } = setup(20);
  const { id } = service.addSim("Sam");
  await assert.rejects(service.send(id, "hi"), /Take over/);
  service.simMessage(id, "hi");
  service.setMode(id, "you");
  await service.idle();
  await service.send(id, "Pigeon support, how may I coo?");
  assert.deepEqual(chat(id).messages.map((m) => m.who), ["friend", "you"]);
});

test("replies are blocked after 24 hours", async () => {
  const { service, store, incoming } = setup();
  incoming("hi", "a"); await service.idle();
  service.setMode("1555", "you");
  store.updateChat("1555", { last_in: Date.now() - 25 * 3600_000 });
  await assert.rejects(service.send("1555", "hey"), /24 hours/);
});

test("repeat deliveries are ignored and receipts only move forward", async () => {
  const { service, chat, incoming } = setup();
  incoming("hi", "a"); incoming("hi", "a"); await service.idle();
  assert.equal(chat("1555").messages.length, 2);
  const receipt = (status: string) => service.fromWhatsApp({ messages: [], receipts: [{ id: "out-1", status, error: null }] });
  receipt("read"); receipt("delivered");
  assert.equal(chat("1555").messages[1].status, "read");
});

test("the webhook checks the token and signature", async (t) => {
  const { service, chat } = setup();
  const server = webhook(service, config).listen(0); t.after(() => server.close());
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/webhook`;
  assert.equal((await fetch(`${url}?hub.mode=subscribe&hub.verify_token=no&hub.challenge=9`)).status, 403);
  assert.equal(await (await fetch(`${url}?hub.mode=subscribe&hub.verify_token=verify&hub.challenge=9`)).text(), "9");
  const body = JSON.stringify({ entry: [{ changes: [{ field: "messages", value: {
    metadata: { phone_number_id: "PN" }, contacts: [{ wa_id: "1555", profile: { name: "Sam" } }],
    messages: [{ from: "1555", id: "m1", type: "text", text: { body: "hello" } }] } }] }] });
  const post = (sig: string) => fetch(url, { method: "POST", body, headers: { "x-hub-signature-256": sig } });
  assert.equal((await post("sha256=nope")).status, 401);
  assert.equal(service.state().chats.length, 0);
  assert.equal((await post("sha256=" + createHmac("sha256", "secret").update(body).digest("hex"))).status, 200);
  await service.idle();
  assert.match(chat("1555").messages[1].text, /Hello Sam/);
  assert.equal((await fetch(url.replace("webhook", "api/state"))).status, 404);
});

test("the dashboard refuses other websites", async (t) => {
  const { service } = setup();
  const server = dashboard(service).listen(0); t.after(() => server.close());
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const post = (headers = {}) => fetch(`${url}/api/chats`, { method: "POST", body: '{"name":"Sam"}', headers });
  assert.equal((await post({ origin: "https://evil.example" })).status, 403);
  assert.equal((await post()).status, 200);
  assert.equal((await fetch(`${url}/api/script`, { method: "PUT", body: '{"steps":[]}' })).status, 400);
});
