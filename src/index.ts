/** Public editor API of the library build. All other modules are internal. */
export { InlineChangeEditor } from "@/InlineChangeEditor";

/** Configuration, change, marker and author types used by `InlineChangeEditor`. */
export type {
  ChangeType,
  EditorChange,
  EditorTarget,
  EditorUser,
  EditorUserStyles,
  InlineChangeEditorConfig,
  MarkerDescriptionContext,
  MarkerDescriptionFormatter,
  MarkerConfig,
  MarkerOptions,
  MarkerStyle,
  ResolvedEditorConfig,
  UpdatableOption,
  UserMarkerStyles,
} from "~/types/InlineChangeEditor";

/** Command names and payload types accepted by the command API and event. */
export type {
  CommandOptions,
  DirectionalDeletion,
  EditCommand,
  EditorCommand,
} from "~/types/commands";

/** Event payload types dispatched by the editing host. */
export type {
  ChangeEventDetail,
  CommandEventDetail,
  OptionChangeEventDetail,
} from "~/types/events";

/** Undo and redo history action names accepted by editor commands. */
export type { HistoryAction } from "~/types/history";
