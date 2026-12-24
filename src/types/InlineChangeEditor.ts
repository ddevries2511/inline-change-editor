/** An editing host or a selector resolving to one. */
export type EditorTarget = HTMLElement | string;

/** The type of change: a key of the `tags` and `classes` options, not a tag name itself. */
export type ChangeType = "ins" | "del";

/** Values used to create a localized accessible description for a change marker. */
export interface MarkerDescriptionContext {
  /** Whether the marker represents inserted or deleted content. */
  type: ChangeType;
  /** Author recorded on the marker, or an empty string for legacy markup without author data. */
  author: string;
  /** ISO timestamp of the last edit, or an empty string when legacy markup has no timestamp. */
  lastUpdatedAt: string;
  /** Text represented by the marker, available to custom formatters. */
  text: string;
  /** Original block tag for an empty block-boundary deletion. */
  blockTag?: string;
}

/** Formats marker text for its `title` and `aria-label` attributes. */
export type MarkerDescriptionFormatter = (context: MarkerDescriptionContext) => string;

/** Author identity stored on newly tracked changes. */
export interface EditorUser {
  id: string;
  name: string;
}

/** Elements and CSS classes used to create and recognize change markers. */
export interface MarkerConfig {
  /** Tag names, including custom elements. Invalid names throw when the editor is created. */
  tags: Record<ChangeType, string>;
  /** Space-separated class names, or empty to identify markers by tag alone. */
  classes: Record<ChangeType, string>;
}

/** Marker markup to override. Omitted tags and classes keep their defaults. */
export interface MarkerOptions {
  tags?: Partial<MarkerConfig["tags"]>;
  classes?: Partial<MarkerConfig["classes"]>;
}

/** CSS properties applied to one marker type for an author. */
export interface MarkerStyle {
  /** CSS background color for the marker. */
  backgroundColor?: string;
  /** CSS filter applied to media inside the marker. */
  mediaFilter?: string;
}

/** Marker styles for a single author. */
export interface UserMarkerStyles {
  ins?: MarkerStyle | string;
  del?: MarkerStyle | string;
}

/** Author ID to marker-style mappings. */
export type EditorUserStyles = Record<string, UserMarkerStyles>;

/** Configuration for the `InlineChangeEditor`. Omitted values keep their defaults. */
export interface InlineChangeEditorConfig {
  /** Change-tracking behavior. */
  tracking?: {
    /** Whether tracking starts enabled. */
    enabled?: boolean;
  };
  /** Visibility of tracked changes and empty block markers. */
  display?: {
    /** Whether changes start shown, rather than hidden to read the text as if they were accepted. */
    showChanges?: boolean;
    /** Whether empty block-boundary deletions start with a visible block mark. */
    showBlockMarkers?: boolean;
    /** Whether authors receive different default marker colors instead of shared green/red colors. */
    differentialColors?: boolean;
  };
  /** Resolution and edit permissions for tracked changes. */
  changes?: {
    /** Whether resolving changes removes empty structural wrappers. */
    cleanupEmptyShells?: boolean;
    /** Whether users may edit insertion markers created by other users. */
    allowEditingOtherUsersChanges?: boolean;
  };
  /** The author of subsequent edits. */
  user?: EditorUser;
  /** Localized description used for every marker's `title` and `aria-label`. */
  formatMarkerDescription?: MarkerDescriptionFormatter;
  /** Markup used for insertions and deletions. */
  markers?: MarkerOptions;
  /** Author-specific insertion and deletion styles. */
  styles?: EditorUserStyles;
  /** Backward-compatible descriptive alias for `styles`. */
  markerStyles?: EditorUserStyles;
}

/** The editor configuration with all defaults applied, as returned by `getOption`. */
export interface ResolvedEditorConfig {
  tracking: {
    enabled: boolean;
  };
  display: {
    showChanges: boolean;
    showBlockMarkers: boolean;
    differentialColors: boolean;
  };
  changes: {
    cleanupEmptyShells: boolean;
    allowEditingOtherUsersChanges: boolean;
  };
  user: EditorUser;
  formatMarkerDescription: MarkerDescriptionFormatter;
  markers: MarkerConfig;
  styles: EditorUserStyles;
}

/** Option groups that setters can change after the editor is created. */
export type UpdatableOption = "tracking" | "display" | "changes" | "user";

/** A tracked insertion or deletion, grouped across table cells and other split markers. */
export interface EditorChange {
  /** Stable identity shared by every marker in the change. */
  id: string;
  /** Whether the change adds or removes content. */
  type: ChangeType;
  /** Author recorded when the change was first created. */
  user: EditorUser;
  /** ISO timestamp of the change, or the first marker's timestamp. */
  timestamp: string;
  /**
   * ISO timestamp of the latest edit to any of the change's markers, or an empty string when legacy
   * markup has no timestamp.
   */
  lastUpdatedAt: string;
  /** Plain text represented by the change. */
  text: string;
}
