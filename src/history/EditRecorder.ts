import { dispatchEditorEvent } from "@/dom/events";
import { restoreMutations } from "@/dom/mutations";
import { createSavedSelection } from "@/dom/selection";
import { EditHistory } from "@/history/EditHistory";
import type { SavedSelection } from "~/types/dom";
import type { EditBatch, HistoryAction } from "~/types/history";

/**
 * Collects the DOM mutations of each edit into one undo step and announces it with a bubbling
 * `ice-change` event. Mutations outside an edit are ignored. Call contentReplaced() to clear the
 * history when replacing the entire document.
 */
export class EditRecorder {
  private readonly editor: HTMLElement;

  /** Edits from all authors, in the order they were applied to this host. */
  private readonly history = new EditHistory();

  private pending?: EditBatch;

  /** Keeps mutations delivered before `input`, including intermediate composition candidates. */
  private readonly observer = new MutationObserver((records) => this.deliver(records));

  /** Observes structural changes, text and marker metadata until disconnected. */
  constructor(editor: HTMLElement) {
    this.editor = editor;
    this.observer.observe(editor, {
      subtree: true,
      childList: true,
      characterDataOldValue: true,
      attributeOldValue: true,
    });
  }

  /** The edit in progress, if any. */
  public get batch(): Readonly<EditBatch> | undefined {
    return this.pending;
  }

  /**
   * Starts an edit, capturing the selection before it rather than the range it changes.
   *
   * @param shouldDiff - Whether browser-applied mutations should be diffed and replayed as tracked
   *   changes after `input`.
   */
  public begin(shouldDiff: boolean) {
    this.take();
    this.pending = { before: createSavedSelection(this.editor), mutations: [], diff: shouldDiff };
  }

  /**
   * Marks where the browser's removal of a dragged source ends and its drop begins.
   *
   * Use this between `deleteByDrag` and `insertFromDrop` mutation batches.
   */
  public markDropStep() {
    if (this.pending) {
      this.pending.dropStep = this.collect().length;
    }
  }

  /**
   * Adds mutations still queued by the observer to the edit in progress.
   *
   * @returns Every mutation in the current edit in chronological order.
   */
  public collect(): readonly MutationRecord[] {
    if (!this.pending) {
      return [];
    }
    this.pending.mutations.push(...this.observer.takeRecords());
    return this.pending.mutations;
  }

  /**
   * Ends the edit and returns both delivered and still-queued mutations.
   *
   * @returns The complete mutation batch in chronological order.
   */
  public take() {
    const records = (this.pending?.mutations ?? []).concat(this.observer.takeRecords());
    this.pending = undefined;
    return records;
  }

  /**
   * Starts the edit that replays a restored native edit as tracked changes. History needs only that
   * result, so the queued records of the browser's edit and its reversal are dropped.
   */
  public beginReplay(before: SavedSelection | undefined) {
    this.observer.takeRecords();
    this.pending = { before, mutations: [], diff: false };
  }

  /**
   * Records the edit as one undo step and announces it if it changed the content.
   *
   * @param inputType - Input or command name associated with the edit.
   * @returns Whether the edit changed the content.
   */
  public record(inputType: string) {
    const before = this.pending?.before;
    const mutations = this.take();
    this.history.record(inputType, {
      before,
      after: createSavedSelection(this.editor),
      mutations,
    });
    if (mutations.length) {
      this.announce(inputType);
    }
    return mutations.length > 0;
  }

  /** Applies a synchronous edit, rolling back partial DOM changes if it throws. */
  public run(inputType: string, change: () => void) {
    this.begin(false);
    return this.complete(inputType, () => {
      change();
      return true;
    });
  }

  /** Applies replayed native edits under the same rollback protection as commands. */
  public runReplay(inputType: string, before: SavedSelection | undefined, change: () => void) {
    this.beginReplay(before);
    return this.complete(inputType, () => {
      change();
      return true;
    });
  }

  /** Applies a synchronous edit that will be completed by a following native input event. */
  public beginSynchronous(change: () => void) {
    this.begin(false);
    this.applyPending(change);
  }

  /** Applies a change to an open native edit and records it only when the change was adopted. */
  public complete(inputType: string, change: () => boolean) {
    let didApply = false;
    this.applyPending(() => {
      didApply = change();
    });
    return didApply && this.record(inputType);
  }

  /** Restores partial DOM changes if a synchronous edit throws. */
  private applyPending(change: () => void) {
    try {
      change();
    } catch (error) {
      try {
        this.rollbackPending();
      } catch (rollbackError) {
        this.history.clear();
        const failure = new AggregateError(
          [error, rollbackError],
          "The edit failed and its DOM changes could not be fully restored",
          { cause: error },
        );
        throw failure;
      }
      throw error;
    }
  }

  /** Reverses mutations from a failed edit and restores its captured selection. */
  private rollbackPending() {
    const before = this.pending?.before;
    const mutations = this.take();
    try {
      restoreMutations(mutations);
      if (before) {
        this.editor.ownerDocument
          .getSelection()
          ?.setBaseAndExtent(...before.anchor, ...before.focus);
      }
    } finally {
      this.observer.takeRecords();
    }
  }

  /**
   * Checks whether undo or redo has an available step.
   *
   * @param action - Undo or redo action.
   * @returns Whether the action can be applied.
   */
  public canApply(action: HistoryAction) {
    return this.history.canApply(action);
  }

  /**
   * Undoes or redoes one step and announces it.
   *
   * @param action - Undo or redo action.
   * @returns Whether a step was applied.
   */
  public apply(action: HistoryAction) {
    this.take();
    if (!this.history.apply(action, this.editor, this.observer)) {
      return false;
    }
    this.announce(action);
    return true;
  }

  /** Ends the current typing run, so the next edit gets its own undo step. */
  public breakGroup() {
    this.history.breakGroup();
  }

  /** Ends the current typing run if the caret has moved since. */
  public breakIfMoved() {
    this.history.breakIfMoved(this.editor);
  }

  /**
   * Clears undo state after a caller explicitly replaces the editor's whole content.
   *
   * Call this only for whole-document replacement, not ordinary plugin or highlighter mutations.
   */
  public contentReplaced() {
    this.take();
    this.history.clear();
  }

  /**
   * Applies a change that is not an edit, such as hiding the changes, without recording it, so
   * neither undo nor replaying a native edit in progress reverts it. Mutations queued before it
   * still reach the edit in progress.
   *
   * @param change - View-only or metadata-only operation to apply.
   */
  public ignore(change: () => void) {
    this.deliver(this.observer.takeRecords());
    change();
    this.observer.takeRecords();
  }

  /** Stops observing and forgets the history. */
  public disconnect() {
    this.observer.disconnect();
    this.pending = undefined;
    this.history.clear();
  }

  /** Collects mutations only while an edit is in progress. */
  private deliver(records: MutationRecord[]) {
    this.pending?.mutations.push(...records);
  }

  /**
   * Notifies listeners once an edit, undo or redo is in the DOM, including its markers. Unlike
   * `input`, which can arrive before native typing is replayed as tracked changes.
   */
  private announce(inputType: string) {
    dispatchEditorEvent(this.editor, "ice-change", { inputType });
  }
}
