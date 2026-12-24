import type { CommandOptions, EditorCommand } from "~/types/commands";
import type { UpdatableOption } from "~/types/InlineChangeEditor";

/** Detail of the `ice-change` event. */
export interface ChangeEventDetail {
  /** The edit's `InputEvent.inputType` or command, or `historyUndo`/`historyRedo` for undo and redo. */
  inputType: string;
}

/** Detail of the `ice-command-request` event: a command and its options for `executeCommand`. */
export interface CommandEventDetail extends CommandOptions {
  command: EditorCommand;
}

/** Detail of the `ice-option-change` event. */
export interface OptionChangeEventDetail {
  /** The changed option group; `getOption(option)` returns its new value. */
  option: UpdatableOption;
}

/** Events the editor dispatches on its host, by type. */
export interface EditorEventDetailMap {
  "ice-change": ChangeEventDetail;
  "ice-option-change": OptionChangeEventDetail;
}

declare global {
  interface HTMLElementEventMap {
    /** Dispatched on the host after each recorded edit, undo or redo. */
    "ice-change": CustomEvent<ChangeEventDetail>;
    /** Dispatched to the host to run a command; canceled by the editor once applied. */
    "ice-command-request": CustomEvent<CommandEventDetail>;
    /** Dispatched on the host after a setter changes an option. */
    "ice-option-change": CustomEvent<OptionChangeEventDetail>;
  }
}
