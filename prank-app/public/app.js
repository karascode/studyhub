import { glassify, plumage } from "/glass.js";

const $ = (id) => document.getElementById(id);
const h = (tag, props = {}, ...kids) => {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k in el) el[k] = v;
    else el.setAttribute(k, v);
  }
  el.append(...kids.filter((k) => k != null));
  return el;
};

let state = null, view = "chats", chatId = null;
let draft = null, dirty = false, stepId = null;   // script being edited
const typed = new Map();                          // unsent text, per chat

async function api(method, path, body) {
  const res = await fetch(`/api/${path}`, { method, body: body && JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "Something went wrong.");
  return data;
}
let toastTimer;
function toast(text) {
  $("toast").textContent = text;
  $("toast").classList.add("on");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $("toast").classList.remove("on"), 4000);
}
/** Runs an action and shows its error, if any. Resolves true on success. */
const attempt = (fn) => Promise.resolve().then(fn).then(() => true, (e) => {
  toast(e instanceof TypeError ? "Coo isn't running. Start it again in the terminal." : e.message);
  return false;
});

/* ---------- Loading ---------- */
let loading = false, again = false;
async function load() {
  if (loading) { again = true; return; }
  loading = true;
  await attempt(async () => {
    state = await api("GET", "state");
    if (!dirty) draft = structuredClone(state.script);
    render();
  });
  loading = false;
  if (again) { again = false; load(); }
}
const current = () => state.chats.find((c) => c.id === chatId);

/* ---------- Chats ---------- */
const tagFor = (c) => c.stopped ? ["Stopped", ""] : c.mode === "you" ? ["You", "you"] : c.done ? ["Finished", ""] : ["Bot", "bot"];

function describe(c) {
  if (c.stopped) return `${c.name} replied STOP. They can text START to come back.`;
  if (!c.windowOpen) return `Waiting for ${c.name} to write. It's been over 24 hours.`;
  if (c.mode === "you") return "You're live. The bot is staying quiet.";
  if (c.done) return "The prank is over and they know it was you.";
  if (!c.step) return "The bot will answer their first message.";
  return `The bot is at "${state.script.steps.find((s) => s.id === c.step)?.title ?? "a removed step"}".`;
}

const drawn = new Map();   // container -> { chat, ids }
function drawMessages(box, c, mine) {
  const seen = drawn.get(box);
  const fresh = !seen || seen.chat !== c.id;
  const ids = fresh ? new Set() : seen.ids;
  const visible = box.offsetParent !== null;
  // A hidden box can't hold its scroll position, so return to the newest message.
  const atEnd = fresh || !seen.visible || box.scrollHeight - box.scrollTop - box.clientHeight < 80;
  const phone = mine === "friend";
  const nodes = c.messages.map((m) => {
    const out = phone ? m.who === "friend" : m.who !== "friend";
    const cls = ["msg", out ? "out" : "in", !phone && m.who !== "friend" && m.who, m.status === "failed" && "failed", !fresh && !ids.has(m.id) && "new"];
    return h("div", { className: cls.filter(Boolean).join(" ") }, m.text);
  });
  const last = c.messages.at(-1);
  if (!phone && last && last.who !== "friend") {
    const by = last.who === "bot" ? "Bot" : "You";
    const failed = last.status === "failed";
    nodes.push(h("p", { className: `note right${failed ? " error" : ""}` }, failed ? `Not sent. ${last.error ?? ""}` : `${by}, ${last.status}`));
  }
  if (c.typing) nodes.push(h("div", { className: `msg typing ${phone ? "in" : "out bot"}`, ariaLabel: "Bot is typing" }, h("i"), h("i"), h("i")));
  if (!nodes.length) nodes.push(h("p", { className: "hint" }, phone ? "Say hi to get started." : c.channel === "sim" ? `Text as ${c.name} from the phone. The bot answers here.` : "No messages yet."));
  // Unchanged messages keep their element, so an arriving one doesn't restart animations.
  const old = [...box.children];
  nodes.forEach((n, i) => {
    if (!old[i]) box.append(n);
    else if (old[i].textContent !== n.textContent || old[i].className.replace(" new", "") !== n.className.replace(" new", "") || fresh) old[i].replaceWith(n);
  });
  old.slice(nodes.length).forEach((n) => n.remove());
  drawn.set(box, { chat: c.id, visible, ids: new Set(c.messages.map((m) => m.id)) });
  if (atEnd) box.scrollTop = box.scrollHeight;
}

function renderChat(c) {
  $("chat-name").textContent = c.name;
  $("chat-state").textContent = describe(c);
  const canSend = !c.stopped && c.windowOpen;
  const sim = c.channel === "sim";
  const act = (label, fn, cls = "") => h("button", { type: "button", className: `btn ${cls}`, onclick: () => attempt(fn) }, label);
  $("chat-actions").replaceChildren(...[
    sim && act(document.body.dataset.phone === "on" ? "Hide phone" : "Show phone", () => { document.body.dataset.phone = document.body.dataset.phone === "on" ? "off" : "on"; drawn.delete($("phone-log")); render(); }, "swap"),
    c.mode === "you" && !c.stopped && act("Hand back to bot", () => api("POST", `chats/${c.id}/mode`, { mode: "bot" })),
    canSend && !c.done && c.messages.length > 0 && act("Reveal prank", () => api("POST", `chats/${c.id}/reveal`)),
    sim && c.messages.length > 0 && act("Restart", () => api("POST", `chats/${c.id}/restart`)),
    !(c.channel === "whatsapp" && c.stopped) && act("Delete", async () => {
      if (!confirm(`Delete the chat with ${c.name}? This can't be undone.`)) return;
      await api("DELETE", `chats/${c.id}`);
    }),
  ].filter(Boolean));
  drawMessages($("log"), c, "you");

  const live = c.mode === "you";
  $("draft").disabled = !live || !canSend;
  // Set unsent words aside while you can't type, so the box can say why.
  if ($("draft").disabled && $("draft").value) { typed.set(c.id, $("draft").value); $("draft").value = ""; grow(); }
  else if (!$("draft").disabled && typed.has(c.id) && !$("draft").value) { $("draft").value = typed.get(c.id); typed.delete(c.id); grow(); }
  $("draft").placeholder = c.stopped ? "They asked to stop" : !c.windowOpen ? "You can reply once they write again" : live ? "Type as pigeon support" : "The bot is answering";
  $("send").hidden = !live; $("send").disabled = !canSend;
  $("takeover").hidden = live; $("takeover").disabled = !canSend;

  $("phone").hidden = !sim;
  if (sim) {
    $("phone-sub").textContent = `What ${c.name} sees`;
    $("phone-draft").placeholder = `Text as ${c.name}`;
    $("phone-draft").setAttribute("aria-label", `Text as ${c.name}`);
    const step = state.script.steps.find((s) => s.id === c.step);
    const choices = c.stopped || c.done ? ["START"] : !c.messages.length ? ["Hi"] : [...(c.mode === "bot" && step ? step.options.map((_, i) => String(i + 1)) : []), "STOP"];
    $("quick").replaceChildren(...choices.map((t) => h("button", { type: "button", className: "btn", onclick: () => attempt(() => api("POST", `chats/${c.id}/friend`, { text: t })) }, t)));
    drawMessages($("phone-log"), c, "friend");
  }
}

/* ---------- Script ---------- */
const touch = () => { dirty = true; scriptStatus(); };
function scriptStatus() {
  $("script-state").textContent = dirty ? "You have unsaved changes." : "Saved. The bot is using this script.";
  $("script-save").disabled = !dirty;
}
const field = (label, input, help) => h("label", { className: "field" }, h("span", {}, label), input, help ? h("small", {}, help) : null);

function renderEditor() {
  scriptStatus();
  const box = $("editor");
  if (stepId === null) {
    $("step-heading").textContent = "Your name and the reveal";
    box.replaceChildren(
      field("Your name", h("input", { value: state.you, maxLength: 40, placeholder: "Who they'll find out it was", onchange: (e) => attempt(async () => { await api("PUT", "you", { name: e.target.value }); toast("Name saved"); }) }), "Used wherever a message says {you}. Saved as soon as you leave the box."),
      field("Reveal message", h("textarea", { value: draft.reveal, maxLength: 1000, oninput: (e) => { draft.reveal = e.target.value; touch(); } }), "Sent after every ending, and when you choose Reveal prank."),
    );
    return;
  }
  const step = draft.steps.find((s) => s.id === stepId);
  $("step-heading").textContent = step.title || "Untitled step";
  const isStart = draft.start === step.id;
  box.replaceChildren(
    field("Step name", h("input", { value: step.title, maxLength: 60, oninput: (e) => { step.title = e.target.value; $("step-heading").textContent = step.title || "Untitled step"; renderList(); touch(); } }), "Only you see this."),
    field("Message", h("textarea", { value: step.text, maxLength: 2000, oninput: (e) => { step.text = e.target.value; touch(); } }), "{name} becomes your friend's name and {you} becomes yours."),
    h("div", { className: "field" },
      h("span", { className: "field-title" }, "Replies they can pick"),
      ...step.options.map((o, i) => h("div", { className: "reply" },
        h("span", {}, String(i + 1)),
        h("input", { value: o.label, maxLength: 100, ariaLabel: `Reply ${i + 1}`, oninput: (e) => { o.label = e.target.value; touch(); } }),
        h("select", { ariaLabel: `Reply ${i + 1} leads to`, onchange: (e) => { o.to = e.target.value; touch(); } },
          ...draft.steps.map((s) => h("option", { value: s.id, selected: s.id === o.to }, `Go to ${s.title}`))),
        h("button", { type: "button", className: "btn", ariaLabel: `Remove reply ${i + 1}`, onclick: () => { step.options.splice(i, 1); touch(); renderEditor(); } }, "Remove"))),
      step.options.length ? null : h("p", { className: "field-help" }, "No replies, so the prank ends here and the reveal is sent."),
      h("div", { className: "editor-foot" },
        h("button", { type: "button", className: "btn", disabled: step.options.length >= 9, onclick: () => { step.options.push({ label: "", to: (draft.steps.find((s) => s.id !== step.id) ?? step).id }); touch(); renderEditor(); [...box.querySelectorAll(".reply input")].at(-1).focus(); } }, "Add reply"),
        isStart ? null : h("button", { type: "button", className: "btn", onclick: () => { draft.start = step.id; touch(); renderEditor(); renderList(); } }, "Make this the first step"),
        isStart ? null : h("button", { type: "button", className: "btn", onclick: () => {
          const used = draft.steps.filter((s) => s !== step && s.options.some((o) => o.to === step.id)).map((s) => s.title);
          if (used.length) return toast(`Other steps lead here: ${used.join(", ")}. Change those first.`);
          draft.steps = draft.steps.filter((s) => s !== step); stepId = draft.start; touch(); renderList(); renderEditor();
        } }, "Delete step"))),
  );
}

/* ---------- Frame ---------- */
function renderList() {
  const row = (title, sub, on, onclick, tag) => h("button", { type: "button", className: "row", "aria-current": String(on), onclick },
    h("strong", {}, h("span", {}, title), tag ? h("span", { className: `tag ${tag[1]}` }, tag[0]) : null), h("small", {}, sub));
  const list = $("list"), top = list.scrollTop, focused = [...list.children].indexOf(document.activeElement);
  if (view === "chats") {
    list.replaceChildren(...state.chats.map((c) => row(c.name, c.typing ? "Bot is typing" : c.messages.at(-1)?.text ?? (c.channel === "sim" ? "Test chat" : "WhatsApp"), c.id === chatId, () => openChat(c.id), tagFor(c))));
  } else {
    const go = (id) => () => { stepId = id; $("editor").scrollTop = 0; renderList(); renderEditor(); };
    list.replaceChildren(
      row("Your name and the reveal", "Used at every ending", stepId === null, go(null)),
      ...draft.steps.map((s) => row(s.title || "Untitled step", s.text || "No message yet", s.id === stepId, go(s.id), s.id === draft.start ? ["First", "bot"] : s.options.length ? null : ["Ending", ""])),
    );
  }
  list.scrollTop = top;
  if (focused >= 0) list.children[focused]?.focus();
}
function openChat(id) {
  if (chatId && $("draft").value) typed.set(chatId, $("draft").value);
  chatId = id;
  $("draft").value = typed.get(id) ?? "";
  $("phone-draft").value = "";
  grow(); render();
}
function render() {
  if (view === "chats" && !current()) { chatId = state.chats[0]?.id ?? null; $("draft").value = typed.get(chatId) ?? ""; }
  const c = view === "chats" ? current() : null;
  document.querySelector(".seg").dataset.at = view;
  document.querySelectorAll("[data-view]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.view === view)));
  const placeholder = view === "chats" ? "New test chat" : "New step";
  $("add-input").placeholder = placeholder;
  $("add-input").setAttribute("aria-label", `${placeholder} name`);
  $("list").setAttribute("aria-label", view === "chats" ? "Chats" : "Script steps");
  $("wa").textContent = state.whatsapp.connected ? "WhatsApp is connected." : state.whatsapp.missing.length ? `WhatsApp is off. Missing from .env: ${state.whatsapp.missing.join(", ")}` : "WhatsApp is off. Test chats stay on this computer.";
  $("chat").hidden = !c;
  $("empty").hidden = view !== "chats" || !!c;
  $("script").hidden = view !== "script";
  if (!c) $("phone").hidden = true;
  renderList();
  if (c) renderChat(c);
}

/* ---------- Events ---------- */
document.querySelectorAll("[data-view]").forEach((b) => b.addEventListener("click", () => {
  if (!state || view === b.dataset.view) return;
  view = b.dataset.view;
  if (view === "script") { if (!draft.steps.some((s) => s.id === stepId)) stepId = draft.start; renderEditor(); }
  render();
}));
$("add").addEventListener("submit", (e) => {
  e.preventDefault();
  const name = $("add-input").value.trim();
  if (!name) return $("add-input").focus();
  attempt(async () => {
    if (view === "chats") { const { id } = await api("POST", "chats", { name }); await load(); openChat(id); }
    else { const id = `step-${Date.now().toString(36)}`; draft.steps.push({ id, title: name, text: "", options: [] }); stepId = id; touch(); renderList(); renderEditor(); }
    $("add-input").value = "";
  });
});
$("empty-add").addEventListener("click", () => attempt(async () => { const { id } = await api("POST", "chats", { name: "Sam" }); await load(); openChat(id); }));

const grow = () => { const d = $("draft"); d.style.height = "auto"; d.style.height = `${d.scrollHeight}px`; };
$("draft").addEventListener("input", () => { typed.delete(chatId); grow(); });
$("draft").addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); $("composer").requestSubmit(); } });
$("composer").addEventListener("submit", async (e) => {
  e.preventDefault();
  const text = $("draft").value.trim(), id = chatId;
  if (!text || $("draft").disabled) return;
  $("draft").value = ""; typed.delete(id); grow();
  if (!await attempt(() => api("POST", `chats/${id}/send`, { text }))) {
    // Give the words back rather than losing them.
    if (id === chatId && !$("draft").value) { $("draft").value = text; grow(); } else typed.set(id, text);
  }
});
$("takeover").addEventListener("click", async () => {
  if (await attempt(() => api("POST", `chats/${chatId}/mode`, { mode: "you" }))) { await load(); $("draft").focus(); }
});
$("phone-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const text = $("phone-draft").value.trim();
  if (!text) return;
  $("phone-draft").value = "";
  if (!await attempt(() => api("POST", `chats/${chatId}/friend`, { text }))) $("phone-draft").value ||= text;
});
$("script-save").addEventListener("click", () => attempt(async () => {
  await api("PUT", "script", draft);
  dirty = false; toast("Script saved"); await load(); renderEditor();
}));
$("script-reset").addEventListener("click", () => {
  if (!confirm("Replace your script with the original pigeon one? This can't be undone.")) return;
  attempt(async () => { await api("DELETE", "script"); dirty = false; await load(); stepId = draft.start; render(); renderEditor(); toast("Original script restored"); });
});
addEventListener("beforeunload", (e) => { if (dirty) e.preventDefault(); });

addEventListener("resize", () => { for (const id of ["log", "phone-log"]) $(id).scrollTop = $(id).scrollHeight; });

plumage($("plumage"));
glassify(document);
new EventSource("/api/events").onmessage = load;   // also fires on reconnect
