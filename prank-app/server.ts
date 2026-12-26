import { fileURLToPath } from "node:url";
import { openStore } from "./lib/store.ts";
import { createService } from "./lib/service.ts";
import { dashboard, webhook } from "./lib/http.ts";
import { configFromEnv, sendText } from "./lib/whatsapp.ts";

const port = Number(process.env.PORT) || 4310;
const webhookPort = Number(process.env.WEBHOOK_PORT) || 4311;
const { config, missing } = configFromEnv(process.env);

const store = openStore(process.env.DB_PATH || fileURLToPath(new URL("./data/coo.db", import.meta.url)));
const service = createService(store, {
  send: config ? (to, text) => sendText(config, to, text) : null,
  missing,
  delay: 900,
});

dashboard(service).listen(port, "127.0.0.1", () => console.log(`Coo is running at http://localhost:${port}`));
if (config) webhook(service, config).listen(webhookPort, "127.0.0.1", () => console.log(`WhatsApp webhook is at http://localhost:${webhookPort}/webhook (point your tunnel here)`));
else if (missing.length) console.log(`WhatsApp is off. Still missing from .env: ${missing.join(", ")}`);
else console.log("WhatsApp is off, so only test chats work. See the README to connect it.");
