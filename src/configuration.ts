import type { ResolvedEditorConfig } from "~/types/InlineChangeEditor";

/** Whether tracked edits are enabled. */
export function isTrackingEnabled(config: ResolvedEditorConfig): boolean {
  return config.tracking.enabled;
}

/** Whether tracked changes are visible. */
export function isShowChangesEnabled(config: ResolvedEditorConfig): boolean {
  return config.display.showChanges;
}

/** Whether block markers are visible. */
export function isShowBlockMarkersEnabled(config: ResolvedEditorConfig): boolean {
  return config.display.showBlockMarkers;
}

/** Whether markers use the differential author color palette. */
export function isDifferentialColorsEnabled(config: ResolvedEditorConfig): boolean {
  return config.display.differentialColors;
}

/** Whether resolving changes removes empty structural shells. */
export function isCleanupEmptyShellsEnabled(config: ResolvedEditorConfig): boolean {
  return config.changes.cleanupEmptyShells;
}

/** Whether edits may modify insertion markers created by other users. */
export function isAllowEditingOtherUsersChangesEnabled(config: ResolvedEditorConfig): boolean {
  return config.changes.allowEditingOtherUsersChanges;
}
