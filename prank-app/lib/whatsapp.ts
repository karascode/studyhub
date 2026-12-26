import { createHmac, timingSafeEqual } from "node:crypto";

export type WhatsAppConfig = { token: string; phoneNumberId: string; appSecret: string; verifyToken: string; graphVersion: string };

export function configFromEnv(env: NodeJS.ProcessEnv): { config: WhatsAppConfig | null; missing: string[] } {
  const need = ["WHATSAPP_TOKEN", "WHATSAPP_PHONE_NUMBER_ID", "WHATSAPP_APP_SECRET", "WHATSAPP_VERIFY_TOKEN"];
  const missing = need.filter((k) => !env[k]);
  if (missing.length) return { config: null, missing: missing.length === need.length ? [] : missing };
  return {
    missing: [],
    config: {
      token: env.WHATSAPP_TOKEN!, phoneNumberId: env.WHATSAPP_PHONE_NUMBER_ID!,
      appSecret: env.WHATSAPP_APP_SECRET!, verifyToken: env.WHATSAPP_VERIFY_TOKEN!,
      graphVersion: env.GRAPH_VERSION || "v23.0",
    },
  };
}

export function validSignature(body: Buffer, header: string | undefined, secret: string) {
  const expected = Buffer.from("sha256=" + createHmac("sha256", secret).update(body).digest("hex"));
  const got = Buffer.from(header ?? "");
  return got.length === expected.length && timingSafeEqual(got, expected);
}

/** Sends one text message and returns WhatsApp's ID for it. */
export async function sendText(c: WhatsAppConfig, to: string, text: string): Promise<string | null> {
  const res = await fetch(`https://graph.facebook.com/${c.graphVersion}/${c.phoneNumberId}/messages`, {
    method: "POST",
    headers: { Authorization: `Bearer ${c.token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ messaging_product: "whatsapp", recipient_type: "individual", to, type: "text", text: { body: text } }),
    signal: AbortSignal.timeout(15_000),
  });
  const data: any = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error?.message || `WhatsApp returned an error (${res.status}).`);
  return data?.messages?.[0]?.id ?? null;
}

export type Incoming = { from: string; name: string; id: string; text: string };
export type Receipt = { id: string; status: string; error: string | null };

export function parseWebhook(payload: any, phoneNumberId: string): { messages: Incoming[]; receipts: Receipt[] } {
  const messages: Incoming[] = [], receipts: Receipt[] = [];
  for (const entry of payload?.entry ?? [])
    for (const change of entry?.changes ?? []) {
      const v = change?.value;
      if (change?.field !== "messages" || v?.metadata?.phone_number_id !== phoneNumberId) continue;
      for (const m of v.messages ?? []) {
        if (!m?.from || !m?.id || m.type === "reaction") continue;
        const contact = (v.contacts ?? []).find((c: any) => c.wa_id === m.from);
        messages.push({
          from: String(m.from), id: String(m.id), name: contact?.profile?.name || `+${m.from}`,
          text: m.type === "text" ? String(m.text?.body ?? "") : `[${m.type}]`,
        });
      }
      for (const s of v.statuses ?? [])
        receipts.push({ id: String(s.id), status: String(s.status), error: s.errors?.[0]?.title ?? null });
    }
  return { messages, receipts };
}
