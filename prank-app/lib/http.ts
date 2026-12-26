import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { readFile } from "node:fs/promises";
import { UserError, type Service } from "./service.ts";
import { parseWebhook, validSignature, type WhatsAppConfig } from "./whatsapp.ts";

const PUBLIC = new URL("../public/", import.meta.url);
const FILES: Record<string, [string, string]> = {
  "/": ["index.html", "text/html; charset=utf-8"],
  "/app.js": ["app.js", "text/javascript; charset=utf-8"],
  "/glass.js": ["glass.js", "text/javascript; charset=utf-8"],
  "/style.css": ["style.css", "text/css; charset=utf-8"],
};

async function readBody(req: IncomingMessage, limit: number) {
  const parts: Buffer[] = [];
  let size = 0;
  for await (const p of req) {
    size += p.length;
    if (size > limit) throw new UserError("That's too large.", 413);
    parts.push(p);
  }
  return Buffer.concat(parts);
}
const json = (res: ServerResponse, status: number, body: unknown) =>
  res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" }).end(JSON.stringify(body));

const isLocal = (host: string | undefined) => /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host ?? "");

/** The private dashboard. It has no login, so it only answers this computer. */
export function dashboard(service: Service) {
  return createServer(async (req, res) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Content-Security-Policy", "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'");
    try {
      // Blocks other websites open in the browser from reaching the dashboard.
      const origin = req.headers.origin;
      if (!isLocal(req.headers.host) || (origin && origin !== `http://${req.headers.host}`)) throw new UserError("Not allowed.", 403);

      const path = new URL(req.url!, "http://localhost").pathname;
      if (req.method === "GET") {
        if (FILES[path]) {
          const [name, type] = FILES[path];
          const file = await readFile(new URL(name, PUBLIC));
          return void res.writeHead(200, { "Content-Type": type, "Cache-Control": "no-cache" }).end(file);
        }
        if (path === "/api/state") return void json(res, 200, service.state());
        if (path === "/api/events") {
          res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store" }).write("data: hi\n\n");
          const off = service.onChange(() => res.write("data: change\n\n"));
          const beat = setInterval(() => res.write(": beat\n\n"), 25_000);
          return void res.on("close", () => { off(); clearInterval(beat); });
        }
        throw new UserError("Not found.", 404);
      }

      const raw = await readBody(req, 1_000_000);
      let body: any = {};
      if (raw.length) try { body = JSON.parse(raw.toString()) ?? {}; } catch { throw new UserError("That isn't valid JSON."); }

      const [, , area, id, action] = path.split("/").map(decodeURIComponent);
      const route = `${req.method} ${area}${id ? "/:id" : ""}${action ? `/${action}` : ""}`;
      let result: unknown = {};
      switch (path.startsWith("/api/") ? route : "") {
        case "POST chats": result = service.addSim(body.name); break;
        case "DELETE chats/:id": service.remove(id); break;
        case "POST chats/:id/friend": service.simMessage(id, body.text); break;
        case "POST chats/:id/send": await service.send(id, body.text); break;
        case "POST chats/:id/mode": service.setMode(id, body.mode); break;
        case "POST chats/:id/reveal": await service.reveal(id); break;
        case "POST chats/:id/restart": service.restart(id); break;
        case "PUT script": service.saveScript(body); break;
        case "DELETE script": service.resetScript(); break;
        case "PUT you": service.saveYou(body.name); break;
        default: throw new UserError("Not found.", 404);
      }
      json(res, 200, result);
    } catch (e) {
      if (!(e instanceof UserError)) console.error(e);
      if (!res.headersSent) json(res, e instanceof UserError ? e.status : 500, { error: e instanceof UserError ? e.message : "Something went wrong. Check the terminal for details." });
      else res.end();
    }
  });
}

/** The only part meant to be reachable from the internet. */
export function webhook(service: Service, config: WhatsAppConfig) {
  return createServer(async (req, res) => {
    try {
      const url = new URL(req.url!, "http://localhost");
      if (url.pathname !== "/webhook") return void res.writeHead(404).end();
      if (req.method === "GET") {
        const q = url.searchParams;
        const ok = q.get("hub.mode") === "subscribe" && q.get("hub.verify_token") === config.verifyToken;
        return void res.writeHead(ok ? 200 : 403, { "Content-Type": "text/plain" }).end(ok ? q.get("hub.challenge") ?? "" : "");
      }
      if (req.method !== "POST") return void res.writeHead(405).end();
      const body = await readBody(req, 4_000_000);
      if (!validSignature(body, req.headers["x-hub-signature-256"] as string | undefined, config.appSecret)) return void res.writeHead(401).end();
      service.fromWhatsApp(parseWebhook(JSON.parse(body.toString()), config.phoneNumberId));
      res.writeHead(200).end();
    } catch (e) {
      console.error("Webhook error:", e instanceof Error ? e.message : e);
      if (!res.headersSent) res.writeHead(e instanceof UserError ? e.status : 500).end();
    }
  });
}
