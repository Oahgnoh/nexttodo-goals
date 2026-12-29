import type { Nt } from "@nexttodo/plugin";
import { same } from "./goals.ts";
import type { Span } from "./review.ts";

type Note = { version: 1; note: string; step: string };
// Missing is editable; an unknown schema is read-only and must not be replaced.
export type Journal = Note | undefined | null;
export const reviewKey = ({ unit, from }: Span) => `review:${unit}:${from}`;
export const limits = { note: 400, step: 200 };

function fail(code: "invalid" | "conflict" | "too_fast"): never {
  throw Object.assign(new Error(code), { code });
}

export function reviewNotes(storage: Pick<Nt["storage"], "get" | "set" | "remove">) {
  let writing = false, retry = 0;
  async function read(span: Span): Promise<Journal> {
    const value = await storage.get(reviewKey(span));
    if (value === undefined) return;
    if (!value || typeof value !== "object" || Array.isArray(value) || value.version !== 1 ||
        typeof value.note !== "string" || value.note.length > limits.note ||
        typeof value.step !== "string" || value.step.length > limits.step || Object.keys(value).length !== 3) return null;
    return { version: 1, note: value.note, step: value.step };
  }
  async function save(span: Span, previous: Journal, note: string, step: string) {
    if (writing || Date.now() < retry) fail("too_fast");
    if (note.length > limits.note || step.length > limits.step) fail("invalid");
    const next: Note | undefined = note.trim() || step.trim() ? { version: 1, note, step } : undefined;
    writing = true;
    try {
      const stored = await read(span);
      if (stored === null || previous === null) fail("conflict");
      if (same(stored, next)) return next; // Lost acknowledgement or duplicate tap.
      if (!same(stored, previous)) fail("conflict");
      if (next) await storage.set(reviewKey(span), next);
      else await storage.remove(reviewKey(span));
      return next;
    } catch (error) {
      if (error && typeof error === "object" && "code" in error && error.code === "too_fast") retry = Date.now() + 2000;
      throw error;
    } finally { writing = false; }
  }
  return { read, save };
}
