import type { Script, Step } from "./script.ts";

export const STOP_NOTE = "Reply STOP to quit at any time.";
export const STOP_CONFIRM = "You won't get any more messages from this number. Reply START if you change your mind.";

const clean = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, "").replace(/\s+/g, " ").trim();

export const isStop = (text: string) => ["stop", "unsubscribe", "stop all", "stopall"].includes(clean(text));
export const isStart = (text: string) => clean(text) === "start";

export type Turn = { replies: string[]; step: string | null; done: boolean };

const format = (step: Step) =>
  [step.text, step.options.map((o, i) => `${i + 1}. ${o.label}`).join("\n")].filter(Boolean).join("\n\n");

/** Works out what the bot says next. `at` is null before the first message. */
export function takeTurn(script: Script, at: string | null, input: string, names: { name: string; you: string }): Turn {
  const fill = (s: string) => s.replace(/\{(name|you)\}/g, (_, k: "name" | "you") => names[k]);
  const current = script.steps.find((s) => s.id === at);

  let next: Step | undefined;
  if (!current) {
    next = script.steps.find((s) => s.id === script.start);
  } else {
    const said = clean(input);
    const choice = current.options.find((o, i) => said === String(i + 1) || said === clean(o.label));
    next = choice && script.steps.find((s) => s.id === choice.to);
    if (!next) {
      const n = current.options.length;
      const hint = n > 1 ? `a number from 1 to ${n}` : "1";
      if (n) return { replies: [`Our pigeons could not read that. Please reply with ${hint}.`], step: current.id, done: false };
      // The step was edited into an ending while this chat was sitting on it.
      return { replies: [fill(script.reveal)], step: current.id, done: true };
    }
  }
  if (!next) return { replies: [], step: at, done: false };

  // The way out is added here rather than in the script, so editing can't remove it.
  const first = fill(format(next)) + (current ? "" : `\n\n${STOP_NOTE}`);
  const done = next.options.length === 0;
  return { replies: done ? [first, fill(script.reveal)] : [first], step: next.id, done };
}
