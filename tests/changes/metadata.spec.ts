import { test } from "@fixtures/editor";
import { expectChangeMetadata, expectDistinctChanges, getChangeId } from "@helpers/changes";
import { pressRepeatedly } from "@helpers/keyboard";
import { placeCaret } from "@helpers/selection";
import { DEFAULT_ICE_CONFIG, TEXT_CONTENT } from "@mocks";
import { expect } from "@playwright/test";

const { tags, classes } = DEFAULT_ICE_CONFIG.markers;
const CREATED_AT = new Date("2026-01-01T09:00:00.000Z");
const UPDATED_AT = new Date("2026-01-01T09:30:00.000Z");

test.describe("change metadata and attribution", () => {
  test.describe("author attribution", () => {
    test("it attributes demo edits to the selected user", async ({ page, editor, paragraph }) => {
      await page.getByLabel("User").selectOption("user2");
      await placeCaret(paragraph, "end");
      await editor.pressSequentially("new author");

      const insertion = paragraph.locator(tags.ins);
      await expect(insertion).toHaveAttribute("data-user-id", "user2");
      await expect(insertion).toHaveAttribute("data-user-name", "Amelia Earhart");
    });
  });

  test.describe("marker metadata", () => {
    test("it adds the correct data attributes to an insertion", async ({
      page,
      editor,
      paragraph,
    }) => {
      await page.clock.setFixedTime(CREATED_AT);
      await placeCaret(paragraph, "end");
      await editor.pressSequentially(TEXT_CONTENT);

      // A new insertion records its author and sets both timestamps to the creation time.
      const insertions = paragraph.locator(tags.ins);
      await expect(insertions).toHaveCount(1);
      await expect(insertions).toContainClass(classes.ins);
      await expect(insertions).toHaveAttribute("data-change-id", /\S/);
      await expectChangeMetadata(insertions, CREATED_AT);
      const author = await insertions.getAttribute("data-user-name");
      const timestamp = await insertions.getAttribute("data-last-change-timestamp");
      const updatedAt = await page.evaluate(
        (value) => new Date(value).toLocaleString(),
        timestamp ?? "",
      );
      const label = await insertions.getAttribute("aria-label");
      expect(label).toContain(`Insertion: content\nAuthor: ${author}\nLast updated ${updatedAt}.`);
      expect(await insertions.getAttribute("title")).toBe(label);

      await placeCaret(paragraph, "start");
      await editor.pressSequentially(TEXT_CONTENT);

      // Identical text inserted elsewhere at the same time still needs a distinct change ID.
      await expectDistinctChanges(insertions);
    });

    test("it adds the correct data attributes to a deletion", async ({ page, paragraph }) => {
      await page.clock.setFixedTime(CREATED_AT);
      await placeCaret(paragraph, "end");
      await pressRepeatedly(page, "Backspace", 3);

      // The deleted suffix shares one marker, author and pair of initial timestamps.
      const deletions = paragraph.locator(tags.del);
      await expect(deletions).toHaveCount(1);
      await expect(deletions).toContainClass(classes.del);
      await expect(deletions).toHaveAttribute("data-change-id", /\S/);
      await expectChangeMetadata(deletions, CREATED_AT);
      const author = await deletions.getAttribute("data-user-name");
      const timestamp = await deletions.getAttribute("data-last-change-timestamp");
      const updatedAt = await page.evaluate(
        (value) => new Date(value).toLocaleString(),
        timestamp ?? "",
      );
      const label = await deletions.getAttribute("aria-label");
      expect(label).toContain(`Deletion: content\nAuthor: ${author}\nLast updated ${updatedAt}.`);
      expect(await deletions.getAttribute("title")).toBe(label);

      await placeCaret(paragraph, "pa".length);
      await page.keyboard.press("Backspace");

      // Deleting a nonadjacent character starts a separate change even with the clock frozen.
      await expectDistinctChanges(deletions);
    });

    test("it updates the data attributes of merged consecutive insertions", async ({
      page,
      editor,
      paragraph,
      insertions,
    }) => {
      await page.clock.setFixedTime(CREATED_AT);
      await placeCaret(paragraph, "end");
      await editor.pressSequentially("dynamic");

      // The first word establishes the insertion's identity before the clock advances.
      await expect(insertions).toHaveText(["dynamic"]);
      const changeId = await getChangeId(insertions);

      await page.clock.setFixedTime(UPDATED_AT);
      await editor.pressSequentially(" text");

      // Continuing to type updates the last-change time, not the ID, author or creation time.
      await expect(insertions).toHaveText([TEXT_CONTENT]);
      await expect(insertions).toHaveAttribute("data-change-id", changeId);
      await expectChangeMetadata(insertions, CREATED_AT, UPDATED_AT);
      const timestamp = await insertions.getAttribute("data-last-change-timestamp");
      const updatedAt = await page.evaluate(
        (value) => new Date(value).toLocaleString(),
        timestamp ?? "",
      );
      await expect(insertions).toHaveAttribute(
        "aria-label",
        `Insertion: content\nAuthor: Smitty Werbenjägermanjensen\nLast updated ${updatedAt}.`,
      );
    });

    test("it updates the data attributes of merged consecutive deletions", async ({
      page,
      paragraph,
      deletions,
    }) => {
      await page.clock.setFixedTime(CREATED_AT);
      await placeCaret(paragraph, "end");
      await pressRepeatedly(page, "Backspace", 2);

      // The first two backspaces establish the deletion's identity.
      await expect(deletions).toHaveText(["ph"]);
      const changeId = await getChangeId(deletions);

      await page.clock.setFixedTime(UPDATED_AT);
      await pressRepeatedly(page, "Backspace", 2);

      // Extending the deletion to the left changes only its text and last-change time.
      await expect(deletions).toHaveText(["raph"]);
      await expect(deletions).toHaveAttribute("data-change-id", changeId);
      await expectChangeMetadata(deletions, CREATED_AT, UPDATED_AT);
    });
  });

  test.describe("change identifiers", () => {
    test("it generates change IDs outside secure contexts", async ({
      page,
      editor,
      paragraph,
      insertions,
    }) => {
      // Plain-HTTP pages have no `crypto.randomUUID`.
      await page.addInitScript(() => {
        Reflect.deleteProperty(Crypto.prototype, "randomUUID");
      });
      await page.reload();
      await placeCaret(paragraph, "end");
      await editor.pressSequentially(TEXT_CONTENT);

      await expect(insertions).toHaveAttribute(
        "data-change-id",
        /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/,
      );
    });
  });
});
