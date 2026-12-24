import type { Locator } from "@playwright/test";
import type { CommandOptions, EditorCommand } from "~/types/commands";
import type { EditorUser } from "~/types/InlineChangeEditor";

/** Playwright locators for the demo editor and the changes in its first paragraph. */
export interface EditorFixtures {
  editor: Locator;
  paragraph: Locator;
  insertions: Locator;
  deletions: Locator;
  customEditor: {
    host: Locator;
    setUser(user: EditorUser): Promise<void>;
    setEnabled(isEnabled: boolean): Promise<void>;
    toggleEnabled(shouldBeEnabled?: boolean): Promise<boolean>;
    setShowChanges(shouldShow: boolean): Promise<void>;
    toggleShowChanges(shouldShow?: boolean): Promise<boolean>;
    getShowBlockMarkers(): Promise<boolean>;
    setShowBlockMarkers(shouldShow: boolean): Promise<void>;
    toggleShowBlockMarkers(shouldShow?: boolean): Promise<boolean>;
    /** Runs a command with serializable options; ranges and clipboard data need the page. */
    executeCommand(
      command: EditorCommand,
      options?: Pick<CommandOptions, "data">,
    ): Promise<boolean>;
    undo(): Promise<boolean>;
    redo(): Promise<boolean>;
    destroy(): Promise<void>;
  };
}

/** Text replaced by the browser, optionally without a preceding `beforeinput` event. */
export interface NativeReplacement {
  from: string;
  to: string;
  beforeInput?: boolean;
}
