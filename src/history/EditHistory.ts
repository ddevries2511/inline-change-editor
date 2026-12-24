import { restoreMutations } from "@/dom/mutations";
import { isSamePoint, createSavedSelection } from "@/dom/selection";
import type { SavedSelection } from "~/types/dom";
import type { HistoryAction, HistoryStep } from "~/types/history";

/** Only uninterrupted typing and single-character deletions can extend a history step. */
const GROUPED_INPUTS = new Set(["insertText", "deleteContentBackward", "deleteContentForward"]);

/**
 * Inserting and normalizing text can create temporary markers and text nodes. Child-list records
 * are only needed if an original node moved or a new node survived the edit.
 */
function hasChildChanges(records: MutationRecord[]) {
  const added = new Set<Node>();
  for (const record of records) {
    if (record.type !== "childList") {
      continue;
    }
    for (const node of record.removedNodes) {
      if (!added.delete(node) && !added.has(record.target)) {
        return true;
      }
    }
    for (const node of record.addedNodes) {
      added.add(node);
    }
  }
  return added.size > 0;
}

/** Keeps a single chronological history for tracked and browser-managed edits to one host. */
export class EditHistory {
  private readonly past: HistoryStep[] = [];
  private readonly future: HistoryStep[] = [];
  private readonly savedValues = new Map<Node, Set<string | null>>();
  private group?: string;

  /**
   * Ends a run without discarding earlier authors' edits.
   *
   * Use this when the caret moves or an edit has a target range, so the next edit gets a separate
   * history step.
   */
  public breakGroup() {
    this.group = undefined;
    this.savedValues.clear();
  }

  /**
   * Ends the current typing run if the browser's caret no longer continues it.
   *
   * @param editor - Host whose live selection is compared with the previous step.
   */
  public breakIfMoved(editor: HTMLElement) {
    if (this.group && !this.continuation(this.group, createSavedSelection(editor))) {
      this.breakGroup();
    }
  }

  /** Releases all history state after a complete content replacement or unsupported DOM restore. */
  public clear() {
    this.past.length = 0;
    this.future.length = 0;
    this.breakGroup();
  }

  /** Finds the previous step only when typing continues at the caret it left behind. */
  private continuation(inputType: string, before?: SavedSelection) {
    if (inputType !== this.group || !before || !isSamePoint(before.anchor, before.focus)) {
      return;
    }
    const previous = this.past.at(-1);
    if (previous?.after && isSamePoint(before.anchor, previous.after.focus)) {
      return previous;
    }
  }

  /**
   * Retains only the first value of each attribute or text node in a run. Keeping every
   * intermediate text prefix would make the space used by a long insertion quadratic.
   */
  private firstValue({ target, attributeName }: MutationRecord) {
    const saved = this.savedValues.get(target) ?? new Set<string | null>();
    if (saved.has(attributeName)) {
      return false;
    }
    saved.add(attributeName);
    this.savedValues.set(target, saved);
    return true;
  }

  /** Keeps structural mutations in order and drops superseded text and attribute changes. */
  private compact(records: MutationRecord[]) {
    const structural = hasChildChanges(records);
    return records.filter((record) =>
      record.type === "childList" ? structural : this.firstValue(record),
    );
  }

  /**
   * Records a completed edit and invalidates redo only when the document actually changed.
   *
   * Consecutive supported typing and character deletion can extend the previous step when the
   * browser caret remains at the point where that step ended.
   *
   * @param inputType - Input or command name associated with the edit.
   * @param step - Selection and mutation snapshot of the completed edit.
   */
  public record(inputType: string, step: HistoryStep) {
    if (!step.mutations.length) {
      return;
    }
    const previous = this.continuation(inputType, step.before);
    if (previous) {
      previous.mutations.push(...this.compact(step.mutations));
      previous.after = step.after;
      return;
    }

    this.breakGroup();
    step.mutations = this.compact(step.mutations);
    if (!step.mutations.length) {
      return;
    }
    if (GROUPED_INPUTS.has(inputType)) {
      this.group = inputType;
    }
    this.future.length = 0;
    this.past.push(step);
  }

  /**
   * Checks whether the requested history action has an available step.
   *
   * @param action - Undo or redo action.
   * @returns Whether `apply()` can execute the action.
   */
  public canApply(action: HistoryAction) {
    return (action === "historyUndo" ? this.past : this.future).length > 0;
  }

  /**
   * Reverses a step in place. The same observer captures the inverse operations for the opposite
   * stack, including moves of existing nodes and changes to marker attributes.
   *
   * @param action - Undo or redo action to apply.
   * @param editor - Editing host used to restore the step's selection.
   * @param observer - Host observer that captures the inverse mutation batch.
   * @returns Whether a history step was applied.
   * @throws The restoration error, after clearing history that no longer matches the DOM.
   */
  public apply(action: HistoryAction, editor: HTMLElement, observer: MutationObserver) {
    this.breakGroup();
    const isUndo = action === "historyUndo";
    const step = (isUndo ? this.past : this.future).pop();
    if (!step) {
      return false;
    }

    try {
      restoreMutations(step.mutations);
    } catch (error) {
      this.clear();
      throw error;
    }
    step.mutations = observer.takeRecords();
    (isUndo ? this.future : this.past).push(step);

    const selection = isUndo ? step.before : step.after;
    if (selection) {
      editor.ownerDocument
        .getSelection()
        ?.setBaseAndExtent(...selection.anchor, ...selection.focus);
    }
    return true;
  }
}
