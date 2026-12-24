import { markerSelector } from "@helpers/changes";
import { CUSTOM_ICE_CONFIG } from "@mocks";
import { test as base, type Page } from "@playwright/test";
import type { EditorFixtures } from "~/types/tests";

/** Mounts a second editor without exposing the demo's tracker on the window. */
async function mountCustomEditor(page: Page) {
  return page.evaluateHandle(async (options) => {
    const source = "/src/InlineChangeEditor.ts";
    const { InlineChangeEditor }: typeof import("@/InlineChangeEditor") = await import(source);
    const host = document.createElement("div");
    host.id = "custom-editor";
    host.textContent = "start";
    document.body.append(host);
    return new InlineChangeEditor(host, options);
  }, CUSTOM_ICE_CONFIG);
}

/** Loads the demo before resolving either editor and its live locators. */
export const test = base.extend<EditorFixtures>({
  page: async ({ page }, use) => {
    await page.goto("/");
    await use(page);
  },
  editor: async ({ page }, use) => use(page.getByRole("textbox", { name: "Document editor" })),
  paragraph: async ({ editor }, use) => use(editor.getByRole("paragraph").first()),
  insertions: async ({ paragraph }, use) => use(paragraph.locator(markerSelector("ins"))),
  deletions: async ({ paragraph }, use) => use(paragraph.locator(markerSelector("del"))),
  customEditor: async ({ page }, use) => {
    const tracker = await mountCustomEditor(page);
    await use({
      host: page.locator("#custom-editor"),
      setUser: (user) => tracker.evaluate((editor, value) => editor.setUser(value), user),
      setEnabled: (enabled) =>
        tracker.evaluate((editor, value) => editor.setEnabled(value), enabled),
      toggleEnabled: (force) =>
        tracker.evaluate((editor, value) => editor.toggleEnabled(value), force),
      setShowChanges: (show) =>
        tracker.evaluate((editor, value) => editor.setShowChanges(value), show),
      toggleShowChanges: (force) =>
        tracker.evaluate((editor, value) => editor.toggleShowChanges(value), force),
      getShowBlockMarkers: () =>
        tracker.evaluate((editor) => editor.getOption("display").showBlockMarkers),
      setShowBlockMarkers: (show) =>
        tracker.evaluate((editor, value) => editor.setShowBlockMarkers(value), show),
      toggleShowBlockMarkers: (force) =>
        tracker.evaluate((editor, value) => editor.toggleShowBlockMarkers(value), force),
      executeCommand: (command, options) =>
        tracker.evaluate((editor, [name, value]) => editor.executeCommand(name, value), [
          command,
          options,
        ] as const),
      undo: () => tracker.evaluate((editor) => editor.undo()),
      redo: () => tracker.evaluate((editor) => editor.redo()),
      destroy: () => tracker.evaluate((editor) => editor.destroy()),
    });
    await tracker.dispose();
  },
});
