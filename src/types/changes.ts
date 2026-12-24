import type { ResolvedEditorConfig } from "~/types/InlineChangeEditor";

/** Editor state and configuration shared by marker and change-management operations. */
export interface EditorContext {
  /** Editing host that owns the markers and limits marker lookups. */
  editor: HTMLElement;
  /** Resolved editor configuration shared by the operation. */
  config: ResolvedEditorConfig;
}

export type MarkerContext = EditorContext;
export type ChangeManagementContext = EditorContext;
export type ChangeResolutionContext = EditorContext;

/** Insertion payload ready to be placed in the editor. */
export type InsertionContent = Text | DocumentFragment;
