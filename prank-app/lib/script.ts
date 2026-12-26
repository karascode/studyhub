export type Option = { label: string; to: string };
export type Step = { id: string; title: string; text: string; options: Option[] };
export type Script = { start: string; reveal: string; steps: Step[] };

export const defaultScript: Script = {
  start: "welcome",
  reveal: "You've been pranked by {you}. There were never any pigeons.",
  steps: [
    {
      id: "welcome",
      title: "Welcome",
      text: "Hello {name}, and thank you for choosing the Pigeon Subscription Service. Your first 12 pigeons have shipped.",
      options: [
        { label: "Track my pigeons", to: "track" },
        { label: "File a pigeon complaint", to: "complaint" },
        { label: "I did not order pigeons", to: "denial" },
      ],
    },
    {
      id: "track",
      title: "Tracking",
      text: "Locating your pigeons...\n\n11 are on a bus. 1 is driving the bus.\n\nHow should we proceed?",
      options: [
        { label: "Let him drive", to: "driver" },
        { label: "Stop the bus", to: "stopbus" },
      ],
    },
    {
      id: "complaint",
      title: "Complaints",
      text: "We take complaints seriously. Yours will be read aloud to the pigeon responsible. What did he do?",
      options: [
        { label: "He stared at me", to: "stare" },
        { label: "He ate my lunch", to: "lunch" },
      ],
    },
    {
      id: "denial",
      title: "Did not order",
      text: "Our records show you nodded at a pigeon last spring. That is a binding agreement.",
      options: [
        { label: "Cancel my plan", to: "cancel" },
        { label: "Fine, upgrade me", to: "upgrade" },
      ],
    },
    {
      id: "driver",
      title: "Let him drive",
      text: "Good call. Gerald has never felt so trusted. He has missed your stop, and every other stop.",
      options: [
        { label: "Speak to Gerald", to: "gerald" },
        { label: "Speak to a manager", to: "manager" },
      ],
    },
    {
      id: "stopbus",
      title: "Stop the bus",
      text: "The bus has stopped. Gerald is upset and has asked for you by name.",
      options: [
        { label: "Apologise to Gerald", to: "gerald" },
        { label: "Speak to a manager", to: "manager" },
      ],
    },
    {
      id: "stare",
      title: "Staring",
      text: "He says you started it. We have footage.",
      options: [
        { label: "Apologise", to: "gerald" },
        { label: "Demand a manager", to: "manager" },
      ],
    },
    {
      id: "lunch",
      title: "Lunch",
      text: "He has reviewed your lunch. Two stars. \"Bread was fine. Needed more bread.\"",
      options: [
        { label: "Let me talk to him", to: "gerald" },
        { label: "Demand a manager", to: "manager" },
      ],
    },
    {
      id: "cancel",
      title: "Cancel",
      text: "To cancel, please return all 12 pigeons in their original packaging. The original packaging was the sky.",
      options: [
        { label: "Speak to a manager", to: "manager" },
        { label: "Keep the pigeons", to: "upgrade" },
      ],
    },
    {
      id: "upgrade",
      title: "Upgrade",
      text: "Welcome to Pigeon Premium. You now have 40 pigeons and one goose. We do not discuss the goose.",
      options: [
        { label: "Ask about the goose", to: "goose" },
        { label: "Speak to a manager", to: "manager" },
      ],
    },
    { id: "gerald", title: "Gerald", text: "You are now connected to Gerald.\n\nCoo.\n\nGerald has ended the chat.", options: [] },
    { id: "manager", title: "Manager", text: "You are now connected to the manager.\n\nThe manager is also a pigeon.", options: [] },
    { id: "goose", title: "The goose", text: "He knows you asked.", options: [] },
  ],
};

/** Returns a message a person can act on, or null when the script is usable. */
export function validateScript(value: unknown): string | null {
  const s = value as Script;
  const str = (v: unknown, max: number) => typeof v === "string" && v.trim() !== "" && v.length <= max;
  if (!s || typeof s !== "object" || !Array.isArray(s.steps) || !s.steps.length) return "The script needs at least one step.";
  if (s.steps.length > 100) return "A script can have up to 100 steps.";
  if (!str(s.reveal, 1000)) return "Write a reveal message, up to 1,000 characters.";
  const ids = new Set<string>();
  for (const step of s.steps) {
    if (!step || !str(step.id, 60) || ids.has(step.id)) return "Every step needs its own ID.";
    ids.add(step.id);
    if (!str(step.title, 60)) return "Give every step a name, up to 60 characters.";
    if (!str(step.text, 2000)) return `Write a message for "${step.title}", up to 2,000 characters.`;
    if (!Array.isArray(step.options) || step.options.length > 9) return `"${step.title}" can have up to 9 replies.`;
  }
  if (!ids.has(s.start)) return "Choose which step comes first.";
  for (const step of s.steps)
    for (const o of step.options) {
      if (!o || !str(o.label, 100)) return `Fill in every reply in "${step.title}".`;
      if (!ids.has(o.to)) return `Choose where "${o.label}" leads in "${step.title}".`;
    }
  return null;
}
