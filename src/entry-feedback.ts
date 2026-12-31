import { isNumeric, type Entry } from "./entries.ts";
import { progressOf, same, validDay, type Goal } from "./goals.ts";
import type { Board } from "./host.ts";
import { inputsFor } from "./links.ts";
import type { Numeric, Result, Score } from "./progress.ts";

export type AddedReceipt = { version: 1; goalId: string; resultId: string | null; id: string; updatedAt: number };

// The entry dialog returns only the identity needed to re-read and verify the
// saved row. Never accept labels, notes or a guessed "latest" entry.
export function addedReceipt(result: unknown): AddedReceipt | undefined {
  if (!result || typeof result !== "object" || Array.isArray(result)) return;
  const added = (result as { added?: unknown }).added;
  if (!added || typeof added !== "object" || Array.isArray(added)) return;
  const r = added as AddedReceipt;
  if (r.version !== 1 || typeof r.goalId !== "string" || !r.goalId || typeof r.id !== "string" || !r.id ||
      (r.resultId !== null && (typeof r.resultId !== "string" || !r.resultId)) ||
      !Number.isSafeInteger(r.updatedAt) || r.updatedAt < 0) return;
  return { version: 1, goalId: r.goalId, resultId: r.resultId, id: r.id, updatedAt: r.updatedAt };
}

export type FeedbackContext = { goal: Goal; result?: Result; mode: Numeric; entry: Entry;
  score: Score; overall: Score };

function contextFor(board: Board, goalId: string, expected: Entry): FeedbackContext | undefined {
  if (board.readError || board.incomplete.has(goalId) || board.creates.some(p => p.link.goalId === goalId) ||
      board.resultCleanup.some(p => p.goalId === goalId)) return;
  const goal = board.goals.find(g => g.id === goalId);
  if (!goal || goal.status !== "active" || goal.archivedAt !== null || goal.summary) return;
  const actual = board.entries.get(goalId)?.find(e => e.id === expected.id);
  if (!actual || !same(actual, expected) || actual.goalId !== goalId) return;
  const results = board.results.get(goalId) ?? [];
  const result = expected.resultId === null ? undefined : results.find(r => r.id === expected.resultId);
  if (expected.resultId !== null && !result) return;
  const mode = result ? result.progress : goal.progress;
  if (!isNumeric(mode) || mode.kind !== actual.kind) return;
  const evaluation = progressOf(goal, results, inputsFor(goalId, board)).evaluation;
  const index = result ? results.indexOf(result) : -1;
  const score = result ? evaluation.parts[index] : evaluation.score;
  if (!score || score.state !== "ready" || score.current === null || score.total === null || score.percent === null) return;
  return { goal, result, mode, entry: actual, score, overall: evaluation.score };
}

export function verifyAdded(board: Board, receipt: AddedReceipt): FeedbackContext | undefined {
  if (!validDay(board.clock.day)) return;
  const entry = board.entries.get(receipt.goalId)?.find(e => e.id === receipt.id);
  if (!entry || entry.version !== 1 || entry.revoked || entry.resultId !== receipt.resultId ||
      entry.goalId !== receipt.goalId || entry.updatedAt !== receipt.updatedAt) return;
  return contextFor(board, receipt.goalId, entry);
}

export function verifyFeedback(board: Board, expected: Entry): FeedbackContext | undefined {
  return contextFor(board, expected.goalId, expected);
}
