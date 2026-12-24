import type { SavedSelection } from "~/types/dom";

/** History commands defined by the Input Events specification. */
export type HistoryAction = "historyUndo" | "historyRedo";

/** An edit in progress, possibly spanning several IME candidate updates. */
export interface EditBatch {
  /** The selection before the edit, including any tracked deletion of selected content. */
  before?: SavedSelection;
  /** Mutations in chronological order, starting with those of the tracked deletion. */
  mutations: MutationRecord[];
  /** Whether the browser's own changes must be diffed and replayed as tracked changes. */
  diff: boolean;
  /** The first mutation of a drop that follows the removal of its dragged source. */
  dropStep?: number;
}

/** One user action, including the mutations needed to reverse its current state. */
export interface HistoryStep {
  before?: SavedSelection;
  after?: SavedSelection;
  mutations: MutationRecord[];
}
