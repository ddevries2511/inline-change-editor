import { readFileSync } from "node:fs";
import type { EditorUser, InlineChangeEditorConfig } from "~/types/InlineChangeEditor";

export const PARAGRAPH_TEXT = "paragraph";
export const TEXT_CONTENT = "dynamic text";

export const MOCK_USER = {
  id: "user1",
  name: "Smitty Werbenjägermanjensen",
} satisfies EditorUser;

export const SECOND_USER = { id: "user2", name: "Second user" } satisfies EditorUser;

/** CSS text of the default stylesheet, which is also shipped as `style.css`. */
export const MARKER_STYLESHEET = readFileSync(
  new URL("../../../src/changes/markerStyles.css", import.meta.url),
  "utf8",
);

export const DEFAULT_ICE_CONFIG = {
  tracking: { enabled: true },
  user: MOCK_USER,
  markers: {
    tags: { ins: "ins", del: "del" },
    classes: { ins: "ice-insert", del: "ice-delete" },
  },
} satisfies InlineChangeEditorConfig;

export const CUSTOM_ICE_CONFIG = {
  ...DEFAULT_ICE_CONFIG,
  markers: {
    tags: { ins: "span", del: "span" },
    classes: { ins: "custom-insert", del: "custom-delete" },
  },
} satisfies InlineChangeEditorConfig;
