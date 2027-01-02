import { deleteContent, getDeletionRange } from "@/changes/deletion";
import {
  adoptTypedText,
  insertContent,
  markBlockBreak,
  removeOrphanedBlockBreaks,
} from "@/changes/insertion";
import {
  getChangeRanges,
  getChanges,
  getChangesInRange,
  getResolvedContent,
  resolveAllChanges,
  resolveChange,
} from "@/changes/management";
import {
  assertDistinctMarkers,
  canEditRange,
  createDefaultMarkerDescription,
  getMarkerDescription,
  getMarkerSelector,
} from "@/changes/markers";
import {
  applyMarkerStyleAttributes,
  SHARED_COLORS_ATTRIBUTE,
  SHOW_BLOCK_MARKERS_ATTRIBUTE,
} from "@/changes/markerStyles";
import { adoptMarkerStyles } from "@/changes/styles";
import { getCurrentContent, writeClipboard } from "@/clipboard/copy";
import {
  isAllowEditingOtherUsersChangesEnabled,
  isCleanupEmptyShellsEnabled,
  isDifferentialColorsEnabled,
  isShowBlockMarkersEnabled,
  isShowChangesEnabled,
  isTrackingEnabled,
} from "@/configuration";
import { hasContent, isDocumentFragment } from "@/dom/elements";
import { dispatchEditorEvent, isInputEvent } from "@/dom/events";
import { applyInReverse, restoreAttributeOnAbort } from "@/dom/mutations";
import {
  createSavedSelection,
  getRangeOrSelection,
  getSelectedRange,
  getSelectionAtEnd,
  getTargetRange,
} from "@/dom/selection";
import { EditRecorder } from "@/history/EditRecorder";
import {
  parseCommandInput,
  parseDeletionStep,
  createInputContent,
  isHistoryAction,
  parseDirectInput,
  shouldDiffNativeInput,
} from "@/input/classify";
import { parseNativeEdits, parseTypedText } from "@/input/native";
import { historyShortcut } from "@/input/shortcuts";
import type { InsertionContent, MarkerContext } from "~/types/changes";
import type { CommandOptions, EditorCommand } from "~/types/commands";
import type { SelectionStep } from "~/types/dom";
import type { CommandEventDetail } from "~/types/events";
import type {
  EditorTarget,
  EditorUser,
  EditorChange,
  InlineChangeEditorConfig,
  ResolvedEditorConfig,
  UpdatableOption,
} from "~/types/InlineChangeEditor";
import type { DirectInput } from "~/types/input";

/**
 * Tracks edits in a contenteditable element, keeping deleted content in deletion markers. Edits
 * take one of two paths. Deletions, pastes and replaced selections are canceled and applied by the
 * editor, as deleted content must stay and pasted markup must be sanitized. Typing at the caret,
 * IME composition, autocorrect and drag and drop are left to the browser; the result is diffed and
 * replayed as tracked changes. Commands use the first path, and every edit becomes one step in a
 * history shared by all authors.
 *
 * Use this class for a tracked text editor, change-review UI or editor-plugin integration. Each
 * instance owns one editing host and can expose changes, resolve them, control visibility and apply
 * edits through commands or native browser input.
 */
export class InlineChangeEditor {
  /** Hosts with an active instance, as a second one would compete for the same edits. */
  private static readonly hosts = new WeakSet<HTMLElement>();

  /** The editing host. */
  private readonly editor: HTMLElement;

  /** Aborted by destroy() to remove listeners and styles and to restore the host. */
  private readonly lifetime = new AbortController();

  /** Updates the host and its stylesheet without modifying the editable content. */
  private readonly reflectShowChanges: (shouldShow: boolean) => void;

  /** Resolved configuration shared by editor operations and their contexts. */
  private readonly config: ResolvedEditorConfig = {
    tracking: { enabled: true },
    display: { showChanges: true, showBlockMarkers: true, differentialColors: true },
    changes: { cleanupEmptyShells: true, allowEditingOtherUsersChanges: true },
    user: { id: "user1", name: "User 1" },
    formatMarkerDescription: createDefaultMarkerDescription,
    markers: {
      tags: { ins: "ins", del: "del" },
      classes: { ins: "ice-insert", del: "ice-delete" },
    },
    stylesheets: Object.freeze([]),
  };

  /** Whether the browser is still editing an IME candidate. */
  private composing = false;

  /** Whether a native edit must be reverted because it targets another user's insertion. */
  private blockedNativeInput = false;

  /** Whether the active IME composition began inside another user's insertion. */
  private blockedComposition = false;

  /** Records each edit as one undo step. */
  private readonly recorder: EditRecorder;

  /**
   * Whether content dragged out of this editor awaits its drop. The browser resolves the drop point
   * before removing the source, so both are diffed together once the drag completes.
   */
  private dragging = false;

  /**
   * Makes the host editable and starts tracking.
   *
   * @param editor - The editing host or a selector for it.
   * @param config - Optional grouped configuration; omitted values use their defaults.
   * @throws Error if the host already has an instance, the markers are invalid or insertions and
   *   deletions can't be told apart.
   */
  constructor(editor: EditorTarget, config?: InlineChangeEditorConfig) {
    this.editor = this.resolveEditorElement(editor);
    if (InlineChangeEditor.hosts.has(this.editor)) {
      throw new Error("An InlineChangeEditor is already attached to this element");
    }
    this.initConfig(config);
    let recorder: EditRecorder | undefined;
    try {
      assertDistinctMarkers(this.markerContext());
      this.describeExistingMarkers();
      this.attach();
      const markerStyleControls = adoptMarkerStyles(this.editor, this.config, this.lifetime.signal);
      this.reflectShowChanges = markerStyleControls.reflectShowChanges;
      this.reflectShowChanges(isShowChangesEnabled(this.config));
      this.reflectBlockMarkers(isShowBlockMarkersEnabled(this.config));
      this.reflectDifferentialColors(isDifferentialColorsEnabled(this.config));
      this.recorder = recorder = new EditRecorder(this.editor);
      this.addEventListeners();
    } catch (error) {
      recorder?.disconnect();
      this.lifetime.abort();
      throw error;
    }
  }

  /** Copies the configuration, so later caller mutations don't affect the editor. */
  private initConfig(config?: InlineChangeEditorConfig) {
    if (!config) {
      return;
    }

    this.config.tracking = { ...this.config.tracking, ...config.tracking };
    this.config.display = { ...this.config.display, ...config.display };
    this.config.changes = { ...this.config.changes, ...config.changes };
    this.config.user = { ...this.config.user, ...config.user };
    this.config.formatMarkerDescription =
      config.formatMarkerDescription ?? this.config.formatMarkerDescription;
    this.config.markers = {
      tags: { ...this.config.markers.tags, ...config.markers?.tags },
      classes: { ...this.config.markers.classes, ...config.markers?.classes },
    };
    if (config.stylesheets) {
      this.config.stylesheets = Object.freeze([...config.stylesheets]);
    }
  }

  /**
   * Adds descriptions and style attributes to markers loaded with the content, initially or after a
   * replacement.
   */
  private describeExistingMarkers() {
    const context = this.markerContext();
    const markers = (["ins", "del"] as const).flatMap((changeType) =>
      [
        ...this.editor.querySelectorAll<HTMLElement>(
          getMarkerSelector(this.config.markers, changeType),
        ),
      ].map((marker) => ({
        marker,
        changeType,
        description: getMarkerDescription(context, marker),
      })),
    );
    markers.forEach(({ marker, changeType, description }) => {
      marker.title = description;
      marker.setAttribute("aria-label", description);
      applyMarkerStyleAttributes(marker, changeType);
    });
  }

  /**
   * Resolves the host from a selector, or returns the given element.
   *
   * @throws Error if no element matches the selector.
   */
  private resolveEditorElement(editor: EditorTarget) {
    if (typeof editor !== "string") {
      return editor;
    }

    const element = document.querySelector<HTMLElement>(editor);
    if (!element) {
      throw new Error(`Element not found for selector: ${editor}`);
    }
    return element;
  }

  /** Makes the host editable until destroy(), which restores its `contenteditable` attribute. */
  private attach() {
    const { editor, lifetime } = this;
    InlineChangeEditor.hosts.add(editor);
    lifetime.signal.addEventListener("abort", () => InlineChangeEditor.hosts.delete(editor));
    restoreAttributeOnAbort(editor, "contenteditable", lifetime.signal);
    editor.setAttribute("contenteditable", "true");
  }

  /** Listens until destroy(), also while tracking is paused. `blur` ends the typing run. */
  private addEventListeners() {
    const options = { signal: this.lifetime.signal };
    this.editor.addEventListener("keydown", this.handleKeyDown, options);
    this.editor.addEventListener("blur", () => this.recorder.breakGroup(), options);
    this.editor.addEventListener("beforeinput", this.handleBeforeInput, options);
    this.editor.addEventListener("input", this.handleInput, options);
    this.editor.addEventListener("compositionstart", this.handleCompositionStart, options);
    this.editor.addEventListener("compositionend", this.handleCompositionEnd, options);
    this.editor.addEventListener("dragend", this.handleDragEnd, options);
    this.editor.addEventListener("copy", this.handleCopy, options);
    this.editor.addEventListener("cut", this.handleCut, options);
    this.editor.addEventListener("ice-command-request", this.handleCommand, options);
  }

  /**
   * Handles undo and redo shortcuts itself: after a canceled edit, the browser has no undo step and
   * fires no `beforeinput` for them.
   */
  private readonly handleKeyDown = (event: KeyboardEvent) => {
    if (this.composing || event.isComposing || event.defaultPrevented) {
      return;
    }
    if (event.target !== this.editor) {
      return;
    }

    this.recorder.breakIfMoved();
    const action = historyShortcut(event);
    if (!action) {
      return;
    }

    // Native undo can target a different editing host when this editor's stack is empty.
    event.preventDefault();
    this.executeCommand(action);
  };

  /** Applies an edit itself, or lets the browser edit and starts collecting its mutations. */
  private readonly handleBeforeInput = (event: InputEvent) => {
    if (event.defaultPrevented || this.composing) {
      return;
    }

    if (isHistoryAction(event.inputType)) {
      // Never let a stale native redo or undo of replayed typing bypass this history.
      if (event.cancelable && event.target === this.editor) {
        event.preventDefault();
        this.executeCommand(event.inputType);
      }
      return;
    }
    if (this.rejectForeignUserEdit(event)) {
      return;
    }
    if (!isTrackingEnabled(this.config)) {
      this.recorder.begin(false);
      return;
    }

    if (event.inputType === "deleteByDrag") {
      this.dragging = true;
    } else if (event.inputType === "insertFromDrop" && this.dragging) {
      // Changing the DOM before the browser inserts would move the drop, so diff the source
      // removal and the insertion as two steps of the same edit.
      this.recorder.markDropStep();
      return;
    }

    if (event.inputType === "insertFromDrop" && event.cancelable && event.dataTransfer) {
      this.applyDirectInput(event, { type: "drop", content: event.dataTransfer });
      return;
    }

    const shouldDiffNative = shouldDiffNativeInput(event);
    const input = event.cancelable && !shouldDiffNative ? parseDirectInput(event) : undefined;
    if (input) {
      this.applyDirectInput(event, input);
    } else {
      this.recorder.begin(shouldDiffNative);
    }
  };

  /** Prevents an edit whose target range intersects another user's insertion. */
  private rejectForeignUserEdit(event: InputEvent) {
    const context = this.markerContext();
    if (isAllowEditingOtherUsersChangesEnabled(context.config)) {
      return false;
    }

    const selected = getSelectedRange(this.editor);
    if (!selected) {
      return false;
    }
    const [target] = event.getTargetRanges();
    const input = parseDirectInput(event);
    const range = input
      ? this.editRange(input, selected, target)
      : getTargetRange(selected, target);
    if (!range || canEditRange(context, range)) {
      return false;
    }

    if (event.cancelable) {
      event.preventDefault();
      if (event.inputType === "insertFromDrop" && this.dragging) {
        this.dragging = false;
        this.restoreBlockedNativeEdit();
      }
      this.recorder.breakGroup();
    } else {
      this.blockedNativeInput = true;
      if (event.inputType === "insertFromDrop" && this.dragging) {
        this.recorder.markDropStep();
      } else {
        this.recorder.begin(true);
      }
    }
    return true;
  }

  /**
   * Records the browser's edit, replaying it as tracked changes if needed. Some browsers send
   * autocorrect and text input without a `beforeinput`, so those are reconciled too.
   */
  private readonly handleInput = (event: Event) => {
    if (!isInputEvent(event)) {
      return;
    }
    if (this.blockedNativeInput && !event.isComposing) {
      this.blockedNativeInput = false;
      if (event.inputType === "insertFromDrop") {
        this.dragging = false;
      }
      this.restoreBlockedNativeEdit();
      return;
    }
    if (this.composing || event.isComposing) {
      return;
    }
    // History steps are recorded when they are applied.
    if (isHistoryAction(event.inputType)) {
      return;
    }
    if (!isTrackingEnabled(this.config)) {
      this.recorder.record(event.inputType);
      return;
    }

    // WebKit announces the drop before the source removal's `input`, so wait for the drop.
    if (event.inputType === "deleteByDrag") {
      return;
    }
    if (event.inputType === "insertFromDrop") {
      this.dragging = false;
    }
    const { batch } = this.recorder;
    const unannounced =
      !batch && (event.inputType === "insertReplacementText" || event.inputType === "insertText");
    if (batch?.diff || unannounced) {
      this.finishNativeInput(event.inputType);
    } else if (batch) {
      this.recordNativeInput(event.inputType);
    }
  };

  /**
   * Records an edit the browser applied itself as one undo step. A paragraph split also tracks the
   * block break it inserted in that step; any other paragraph edit drops the breaks it orphaned.
   */
  private recordNativeInput(inputType: string) {
    const caret = inputType === "insertParagraph" && getSelectedRange(this.editor);
    if (caret) {
      const records = this.recorder.collect();
      const context = this.markerContext();
      const mark = () =>
        markBlockBreak(context, caret.startContainer, records)
        || removeOrphanedBlockBreaks(context);
      if (this.recorder.complete(inputType, mark)) {
        return;
      }
    }
    this.recorder.record(inputType);
  }

  /** Collects all candidate updates of an IME composition in a single edit. */
  private readonly handleCompositionStart = () => {
    this.composing = true;
    const selection = getSelectedRange(this.editor);
    this.blockedComposition = Boolean(selection && !canEditRange(this.markerContext(), selection));
    this.recorder.begin(isTrackingEnabled(this.config) || this.blockedComposition);
  };

  /** Tracks only the final difference once the IME commits or cancels the composition. */
  private readonly handleCompositionEnd = () => {
    this.composing = false;
    if (this.blockedComposition) {
      this.blockedComposition = false;
      this.restoreBlockedNativeEdit();
    } else if (isTrackingEnabled(this.config)) {
      this.finishNativeInput("insertCompositionText");
    } else {
      this.recorder.record("insertCompositionText");
    }
  };

  /** Tracks content moved to another drop target; a canceled drag leaves no mutations. */
  private readonly handleDragEnd = () => {
    if (!this.dragging) {
      return;
    }
    this.dragging = false;
    if (isTrackingEnabled(this.config) && this.recorder.batch?.diff) {
      this.finishNativeInput("deleteByDrag");
    }
  };

  /** Restores browser mutations from an edit that permission checks rejected. */
  private restoreBlockedNativeEdit() {
    const { dropStep } = this.recorder.batch ?? {};
    const { caret } = parseNativeEdits(this.editor, this.recorder.take(), dropStep) ?? {};
    if (caret) {
      this.editor.ownerDocument.getSelection()?.collapse(caret.startContainer, caret.startOffset);
    }
    this.recorder.breakGroup();
  }

  /** Copies the selection as it currently reads, even while tracking is paused. */
  private readonly handleCopy = (event: ClipboardEvent) => {
    if (!event.defaultPrevented) {
      this.copySelection(event);
    }
  };

  /**
   * Copies the selection like `copy`, then requests its deletion. Canceling the cut also cancels
   * the browser's removal, so the request takes the place of its `deleteByCut`.
   */
  private readonly handleCut = (event: ClipboardEvent) => {
    if (!isTrackingEnabled(this.config) || this.composing || event.defaultPrevented) {
      return;
    }
    if (!this.copySelection(event)) {
      return;
    }
    this.editor.dispatchEvent(
      new InputEvent("beforeinput", {
        inputType: "deleteByCut",
        bubbles: true,
        cancelable: true,
        composed: true,
      }),
    );
  };

  /** Runs a command for callers that only hold the host, canceling the event if it applied. */
  private readonly handleCommand = (event: CustomEvent<CommandEventDetail>) => {
    // Callers outside TypeScript can omit the detail.
    if (event.defaultPrevented || !event.detail) {
      return;
    }
    const { command, ...options } = event.detail;
    if (this.executeCommand(command, options)) {
      event.preventDefault();
    }
  };

  /**
   * Writes the current text of a selection with changes to the clipboard.
   *
   * @returns Whether the browser's own copy was replaced.
   */
  private copySelection(event: ClipboardEvent) {
    const range = getSelectedRange(this.editor);
    const content = range && !range.collapsed && getCurrentContent(this.markerContext(), range);
    if (!content || !event.clipboardData) {
      return false;
    }
    event.preventDefault();
    writeClipboard(event.clipboardData, content);
    return true;
  }

  /**
   * Replays native changes right to left to keep earlier ranges and the live caret valid. Text
   * typed into the author's own insertion is tracked as it stands instead.
   */
  private finishNativeInput(inputType: string) {
    const { before, dropStep } = this.recorder.batch ?? {};
    const context = this.markerContext();
    const typed = parseTypedText(this.recorder.collect(), createSavedSelection(this.editor));
    if (typed && this.recorder.complete(inputType, () => adoptTypedText(context, typed))) {
      return;
    }

    const { edits = [], caret } =
      parseNativeEdits(this.editor, this.recorder.take(), dropStep) ?? {};
    // The live caret follows the replay, so read the original position first.
    const doc = this.editor.ownerDocument;
    const step = parseDeletionStep(inputType);
    this.recorder.runReplay(inputType, before ?? getSelectionAtEnd(caret), () => {
      applyInReverse(edits, ({ range, text }) => {
        this.replace(context, range, text ? doc.createTextNode(text) : undefined, step);
      });
      if (caret) {
        doc.getSelection()?.collapse(caret.startContainer, caret.startOffset);
      }
    });
  }

  /**
   * Applies a paste, deletion or replacement of selected text itself. Typing at a caret and line
   * breaks are left to the browser once any selected content is tracked as deleted.
   */
  private applyDirectInput(event: InputEvent, input: DirectInput) {
    const selected = getSelectedRange(this.editor);
    const [target] = event.getTargetRanges();
    const range = selected && this.editRange(input, selected, target);
    const isCollapsed = range?.collapsed !== false;
    const shouldHandleNatively = input.type === "text" && (!input.data || isCollapsed);
    if (!range || shouldHandleNatively || (input.type === "lineBreak" && isCollapsed)) {
      this.recorder.begin(shouldHandleNatively);
      return;
    }

    // A line break stays native once the selection is tracked as deleted. A cut has already
    // written the clipboard.
    if (input.type !== "lineBreak") {
      event.preventDefault();
    }
    this.applyInput(event.inputType, input, range, true);
  }

  /**
   * Applies a tracked edit as one undo step. A line break keeps the edit open: the browser splits
   * the block itself and its `input` event records both.
   *
   * @param range - Collapsed to the resulting caret.
   * @param shouldSelect - Whether to move the selection to that caret, as user input does.
   * @returns Whether the edit was applied and, once recorded, whether it changed the content.
   */
  private applyInput(inputType: string, input: DirectInput, range: Range, shouldSelect: boolean) {
    const context = this.markerContext();
    if (!canEditRange(context, range)) {
      this.recorder.breakGroup();
      return false;
    }

    const content = createInputContent(this.editor.ownerDocument, input);
    if (isDocumentFragment(content) && !hasContent(content)) {
      return false;
    }
    if (!content && range.collapsed) {
      return false;
    }

    const apply = () => {
      this.replace(context, range, content, input.type === "delete" ? input.step : undefined);
      if (shouldSelect) {
        this.editor.ownerDocument.getSelection()?.collapse(range.startContainer, range.startOffset);
      }
    };
    if (input.type === "lineBreak") {
      // The browser splits the block after this method; its input event completes the history step.
      this.recorder.beginSynchronous(apply);
      return true;
    }
    return this.recorder.run(inputType, apply);
  }

  /**
   * Resolves the range to edit within this editor: the deletion boundaries for a deletion,
   * otherwise the selection or a command's range.
   *
   * @param target - The browser's own deletion range for a caret, if any.
   * @returns The range, or undefined if the browser should handle the edit.
   */
  private editRange(input: DirectInput, selected: Range, target?: AbstractRange) {
    const selection = this.editor.ownerDocument.getSelection();
    if (!selection) {
      return;
    }
    const range =
      input.type === "delete"
        ? getDeletionRange(this.markerContext(), input.step, selection, selected, target)
        : selected;
    if (!range || !this.editor.contains(range.commonAncestorContainer)) {
      return;
    }
    return range;
  }

  /** Snapshots the host, current author and marker markup for a single edit. */
  private markerContext(): MarkerContext {
    return {
      editor: this.editor,
      config: this.config,
    };
  }

  /**
   * Applies a tracked edit and collapses the range at the resulting caret.
   *
   * @param step - A deletion from the caret, whose direction the caret follows.
   */
  private replace(
    context: MarkerContext,
    range: Range,
    content?: InsertionContent,
    step?: SelectionStep,
  ) {
    if (!canEditRange(context, range)) {
      return;
    }
    if (!range.collapsed) {
      deleteContent(context, range, step, Boolean(content));
    }
    if (content) {
      insertContent(context, range, content);
    }
  }

  /**
   * Pauses or resumes tracking. The host stays editable: edits made while paused get no markers but
   * can still be undone. Does nothing once the instance is destroyed.
   *
   * @param isEnabled - Whether new edits should create tracked changes.
   */
  public setEnabled(isEnabled: boolean) {
    if (this.lifetime.signal.aborted) {
      return;
    }
    this.recorder.breakGroup();
    this.updateOption("tracking", "enabled", isEnabled);
  }

  /**
   * Switches tracking on or off without changing editability or marker visibility.
   *
   * @param shouldBeEnabled - Enables tracking if true and pauses it if false, instead of switching.
   * @returns Whether tracking is now enabled.
   */
  public toggleEnabled(shouldBeEnabled = !isTrackingEnabled(this.config)): boolean {
    if (shouldBeEnabled !== isTrackingEnabled(this.config)) {
      this.setEnabled(shouldBeEnabled);
    }
    return isTrackingEnabled(this.config);
  }

  /**
   * Shows the changes, or hides them to read the text as if they were accepted: deletions disappear
   * and insertions look like the text around them. Editing and tracking continue, and the undo
   * history is unaffected. Does nothing once the instance is destroyed.
   */
  public setShowChanges(shouldShow: boolean) {
    if (this.lifetime.signal.aborted) {
      return;
    }
    this.updateOption("display", "showChanges", shouldShow, () =>
      this.recorder.ignore(() => this.reflectShowChanges(shouldShow)),
    );
  }

  /**
   * Switches between showing and hiding the changes, like `Element.toggleAttribute()`.
   *
   * @param shouldShow - Shows the changes if true and hides them if false, instead of switching.
   * @returns Whether the changes are shown.
   */
  public toggleShowChanges(shouldShow = !isShowChangesEnabled(this.config)): boolean {
    this.setShowChanges(shouldShow);
    return isShowChangesEnabled(this.config);
  }

  /**
   * Shows or hides block marks on empty block-break insertions and deletions. Marks stay hidden
   * while changes are hidden. Does nothing once the instance is destroyed.
   */
  public setShowBlockMarkers(shouldShow: boolean) {
    if (this.lifetime.signal.aborted) {
      return;
    }
    this.updateOption("display", "showBlockMarkers", shouldShow, () =>
      this.recorder.ignore(() => this.reflectBlockMarkers(shouldShow)),
    );
  }

  /**
   * Switches between a different palette color for each author and the shared colors. Does nothing
   * once the instance is destroyed.
   *
   * @param enabled - Whether markers use different default colors for each author.
   */
  public setDifferentialColors(enabled: boolean) {
    if (this.lifetime.signal.aborted) {
      return;
    }
    this.updateOption("display", "differentialColors", enabled, () =>
      this.recorder.ignore(() => this.reflectDifferentialColors(enabled)),
    );
  }

  /**
   * Switches block marks on or off, like `Element.toggleAttribute()`.
   *
   * @param shouldShow - Shows marks if true or hides them if false, instead of switching.
   * @returns Whether marks are now shown.
   */
  public toggleShowBlockMarkers(shouldShow = !isShowBlockMarkersEnabled(this.config)): boolean {
    this.setShowBlockMarkers(shouldShow);
    return isShowBlockMarkersEnabled(this.config);
  }

  /**
   * Enables or disables empty structural wrapper cleanup when resolving changes.
   *
   * @param shouldCleanup - Whether resolutions should remove now-empty structural ancestors.
   */
  public setCleanupEmptyShells(shouldCleanup: boolean) {
    if (this.lifetime.signal.aborted) {
      return;
    }
    this.updateOption("changes", "cleanupEmptyShells", shouldCleanup);
  }

  /**
   * Switches empty structural wrapper cleanup on or off.
   *
   * @param shouldCleanup - Enables cleanup if true or disables it if false, instead of switching.
   * @returns Whether cleanup is now enabled.
   */
  public toggleCleanupEmptyShells(
    shouldCleanup = !isCleanupEmptyShellsEnabled(this.config),
  ): boolean {
    this.setCleanupEmptyShells(shouldCleanup);
    return isCleanupEmptyShellsEnabled(this.config);
  }

  /**
   * Enables or disables editing insertion markers created by other users.
   *
   * @param shouldAllow - Whether edits may modify another user's insertion.
   */
  public setAllowEditingOtherUsersChanges(shouldAllow: boolean) {
    if (this.lifetime.signal.aborted) {
      return;
    }
    this.recorder.breakGroup();
    this.updateOption("changes", "allowEditingOtherUsersChanges", shouldAllow);
  }

  /**
   * Switches whether users may edit insertion markers created by other users.
   *
   * @param shouldAllow - Allows edits if true or prevents them if false, instead of switching.
   * @returns Whether editing other users' changes is now allowed.
   */
  public toggleAllowEditingOtherUsersChanges(
    shouldAllow = !isAllowEditingOtherUsersChangesEnabled(this.config),
  ): boolean {
    this.setAllowEditingOtherUsersChanges(shouldAllow);
    return isAllowEditingOtherUsersChangesEnabled(this.config);
  }

  /** Reflects block-marker visibility in a host attribute used by the adopted stylesheets. */
  private reflectBlockMarkers(shouldShow: boolean) {
    this.editor.toggleAttribute(SHOW_BLOCK_MARKERS_ATTRIBUTE, shouldShow);
  }

  /** Reflects the color mode in a host attribute used by the adopted stylesheets. */
  private reflectDifferentialColors(enabled: boolean) {
    this.editor.toggleAttribute(SHARED_COLORS_ATTRIBUTE, !enabled);
  }

  /**
   * Sets one value of an option group and, if it changed, announces the group with
   * `ice-option-change`.
   *
   * @param reflect - Applies a changed value to the host before listeners are notified.
   */
  private updateOption<
    K extends Exclude<UpdatableOption, "user">,
    F extends keyof ResolvedEditorConfig[K],
  >(option: K, field: F, value: ResolvedEditorConfig[K][F], reflect?: () => void) {
    const group = this.config[option];
    if (group[field] === value) {
      return;
    }
    group[field] = value;
    reflect?.();
    this.announceOptionChange(option);
  }

  /** Notifies listeners that an option group changed, unless the instance is destroyed. */
  private announceOptionChange(option: UpdatableOption) {
    if (!this.lifetime.signal.aborted) {
      dispatchEditorEvent(this.editor, "ice-option-change", { option });
    }
  }

  /**
   * Sets the author of subsequent edits, keeping a copy of the object.
   *
   * @param user - Stable author ID and display name stored on newly created markers.
   */
  public setUser({ id, name }: EditorUser) {
    const { user } = this.config;
    if (user.id === id && user.name === name) {
      return;
    }
    if (user.id !== id) {
      this.recorder.breakGroup();
    }
    this.config.user = { id, name };
    this.announceOptionChange("user");
  }

  /**
   * Applies a command as the matching user input would: tracked, recorded as one undo step and
   * announced with `ice-change`. Edits act on the selection, which collapses to the new caret, or
   * on `options.range`, which leaves the selection in place and always gets its own undo step.
   * Edits are ignored while tracking is paused, during IME composition and after destroy().
   *
   * @param command - Named after the matching `InputEvent.inputType`.
   * @returns Whether the command changed the content.
   */
  public executeCommand(command: EditorCommand, options: CommandOptions = {}): boolean {
    if (this.lifetime.signal.aborted) {
      return false;
    }
    if (isHistoryAction(command)) {
      return !this.composing && this.recorder.apply(command);
    }
    if (!isTrackingEnabled(this.config) || this.composing) {
      return false;
    }

    const input = parseCommandInput(command, options);
    const { range: bounds } = options;
    const selected = getRangeOrSelection(this.editor, bounds);
    const range = input && selected && this.editRange(input, selected);
    if (!input || !range) {
      return false;
    }

    if (bounds) {
      this.recorder.breakGroup();
    }
    const hasChanged = this.applyInput(command, input, range, !bounds);
    if (bounds) {
      this.recorder.breakGroup();
    }
    return hasChanged;
  }

  /**
   * Restores the previous edit and selection.
   *
   * @returns Whether a history step was undone.
   */
  public undo() {
    return this.executeCommand("historyUndo");
  }

  /**
   * Reapplies an undone edit with its original metadata.
   *
   * @returns Whether a history step was redone.
   */
  public redo() {
    return this.executeCommand("historyRedo");
  }

  /**
   * Whether the history has an edit to undo, for example to enable an undo button. Check again
   * after `ice-change` and notifyContentReplaced(). Always false once the instance is destroyed.
   */
  public canUndo(): boolean {
    return !this.lifetime.signal.aborted && this.recorder.canApply("historyUndo");
  }

  /** Whether the history has an undone edit to redo, like canUndo(). */
  public canRedo(): boolean {
    return !this.lifetime.signal.aborted && this.recorder.canApply("historyRedo");
  }

  /**
   * Returns a copy of a resolved option group.
   *
   * @param option - Option group to read.
   * @returns A detached copy with defaults applied, the retained description callback, or the
   *   frozen stylesheet list.
   */
  public getOption<K extends keyof ResolvedEditorConfig>(option: K): ResolvedEditorConfig[K] {
    const value = this.config[option];
    // The stylesheet list is frozen instead, as its sheets can't be cloned.
    return typeof value === "function" || Object.isFrozen(value) ? value : structuredClone(value);
  }

  /**
   * Lists tracked insertions and deletions, including table markers grouped by change ID.
   *
   * @returns Changes in document order with author metadata, timestamps and plain text.
   */
  public getChanges(): EditorChange[] {
    if (this.lifetime.signal.aborted) {
      return [];
    }
    return getChanges(this.markerContext());
  }

  /**
   * Lists tracked insertions and deletions.
   *
   * @returns The same changes as `getChanges()`.
   */
  public listChanges(): EditorChange[] {
    return this.getChanges();
  }

  /**
   * Lists the changes in a range, or in the selection when omitted. A collapsed range finds the
   * changes containing the caret, also at their inner edges. Each change is complete, as with
   * getChanges(), including text from markers outside the range.
   *
   * @param range - A `Range` or `StaticRange` inside the host.
   * @returns The changes in document order, or none if the range or selection isn't in the host.
   */
  public getChangesAt(range?: AbstractRange): EditorChange[] {
    const bounds = this.getLiveRange(range);
    return bounds ? getChangesInRange(this.markerContext(), bounds) : [];
  }

  /**
   * Returns a range around each marker of a change, in document order, for example to select,
   * scroll to or highlight it. A change split across table cells has a marker in each cell.
   *
   * @param id - Stable `data-change-id` shared by every marker in the change.
   * @returns One live range per marker, or an empty array for unknown or destroyed instances.
   */
  public getChangeRanges(id: string): Range[] {
    if (this.lifetime.signal.aborted) {
      return [];
    }
    return getChangeRanges(this.markerContext(), id);
  }

  /**
   * Whether the current user may edit a range, or the selection when omitted. This is false only
   * for another user's insertion while `allowEditingOtherUsersChanges` is disabled, or without a
   * range in the host. It doesn't check that tracking is enabled or that an edit would apply.
   *
   * @param range - A `Range` or `StaticRange` inside the host.
   * @returns Whether the current author is allowed to edit the live range.
   */
  public canEditRange(range?: AbstractRange): boolean {
    const bounds = this.getLiveRange(range);
    return bounds !== undefined && canEditRange(this.markerContext(), bounds);
  }

  /** Copies a caller's range in the host, or the selection, unless the instance is destroyed. */
  private getLiveRange(range?: AbstractRange) {
    return this.lifetime.signal.aborted ? undefined : getRangeOrSelection(this.editor, range);
  }

  /**
   * Returns the HTML that acceptAll() would produce, for example to preview or save the result,
   * without changing the content or history. Still works after destroy(), as the markers stay.
   *
   * @returns Accepted HTML in an inert copy of the host content.
   */
  public getAcceptedContent(): string {
    return getResolvedContent(this.markerContext(), true);
  }

  /**
   * Returns the HTML that rejectAll() would produce.
   *
   * @returns Rejected HTML in an inert copy of the host content.
   */
  public getRejectedContent(): string {
    return getResolvedContent(this.markerContext(), false);
  }

  /**
   * Accepts one change: removals delete their text and insertions keep their text.
   *
   * @param id - Stable change ID returned by `getChanges()` or `getChangesAt()`.
   * @returns Whether the live content changed.
   */
  public acceptChange(id: string): boolean {
    if (this.lifetime.signal.aborted) {
      return false;
    }
    return this.recorder.run("acceptChange", () => resolveChange(this.markerContext(), id, true));
  }

  /**
   * Rejects one change: insertions delete their text and removals restore their text.
   *
   * @param id - Stable change ID returned by `getChanges()` or `getChangesAt()`.
   * @returns Whether the live content changed.
   */
  public rejectChange(id: string): boolean {
    if (this.lifetime.signal.aborted) {
      return false;
    }
    return this.recorder.run("rejectChange", () => resolveChange(this.markerContext(), id, false));
  }

  /**
   * Accepts one change with a generic method name.
   *
   * @param id - Stable change ID returned by `getChanges()` or `getChangesAt()`.
   * @returns Whether the live content changed.
   */
  public accept(id: string): boolean {
    return this.acceptChange(id);
  }

  /**
   * Rejects one change with a generic method name.
   *
   * @param id - Stable change ID returned by `getChanges()` or `getChangesAt()`.
   * @returns Whether the live content changed.
   */
  public reject(id: string): boolean {
    return this.rejectChange(id);
  }

  /**
   * Accepts every tracked insertion and deletion as one undoable edit.
   *
   * @returns Whether at least one tracked change was resolved.
   */
  public acceptAll(): boolean {
    if (this.lifetime.signal.aborted) {
      return false;
    }
    return this.recorder.run("acceptAll", () => resolveAllChanges(this.markerContext(), true));
  }

  /**
   * Rejects every tracked insertion and deletion as one undoable edit.
   *
   * @returns Whether at least one tracked change was resolved.
   */
  public rejectAll(): boolean {
    if (this.lifetime.signal.aborted) {
      return false;
    }
    return this.recorder.run("rejectAll", () => resolveAllChanges(this.markerContext(), false));
  }

  /**
   * Explicit alias for `acceptAll()`.
   *
   * @returns Whether at least one tracked change was resolved.
   */
  public acceptAllChanges(): boolean {
    return this.acceptAll();
  }

  /**
   * Explicit alias for `rejectAll()`.
   *
   * @returns Whether at least one tracked change was resolved.
   */
  public rejectAllChanges(): boolean {
    return this.rejectAll();
  }

  /**
   * Announces that caller-owned code replaced the editor content. This clears undo history and
   * describes the new content's markers, without treating ordinary mutations from highlighters or
   * plugins as a replacement.
   *
   * @throws Error if `formatMarkerDescription` returns an empty description.
   */
  public setContentReplaced() {
    if (this.lifetime.signal.aborted) {
      return;
    }
    this.recorder.contentReplaced();
    this.recorder.ignore(() => this.describeExistingMarkers());
  }

  /**
   * Descriptive alias for `setContentReplaced()`.
   *
   * Use after caller-owned code replaces the complete host document.
   */
  public notifyContentReplaced() {
    this.setContentReplaced();
  }

  /**
   * Stops tracking and detaches from the host: removes the listeners and stylesheet, clears the
   * history and restores the host's `contenteditable` and hidden-changes attributes. Markers stay,
   * so a new instance can continue.
   */
  public destroy() {
    this.config.tracking.enabled = false;
    this.recorder.disconnect();
    this.lifetime.abort();
  }
}
