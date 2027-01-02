import { DEFAULT_ICE_CONFIG, MOCK_USER } from "@mocks";
import { expect, type Locator } from "@playwright/test";
import type { ChangeType, MarkerConfig } from "~/types/InlineChangeEditor";

export const TRANSPARENT_BACKGROUND = "rgba(0, 0, 0, 0)";

/** Shared insertion background of the default stylesheet, also the palette color of `user1`. */
export const INSERTION_BACKGROUND = "rgba(46, 160, 67, 0.2)";
/** Shared deletion background of the default stylesheet, also the palette color of `user1`. */
export const DELETION_BACKGROUND = "rgba(248, 81, 73, 0.2)";
/** Filter the default stylesheet applies to media inside insertions. */
export const INSERTION_FILTER = "sepia(1) saturate(1.5) hue-rotate(70deg)";
/** Filter the default stylesheet applies to media inside deletions. */
export const DELETION_FILTER = "sepia(1) saturate(1.5) hue-rotate(310deg)";

/** Matches both the configured tag and class, including when the two markers share a tag. */
export function markerSelector(
  type: ChangeType,
  config: MarkerConfig = DEFAULT_ICE_CONFIG.markers,
) {
  return `${config.tags[type]}.${config.classes[type]}`;
}

/** Returns the change id of a single change element. */
export async function getChangeId(locator: Locator) {
  const changeId = await locator.getAttribute("data-change-id");
  if (!changeId) {
    throw new Error(`Expected a change ID on ${locator}`);
  }
  return changeId;
}

/** Checks the author and timestamps of a newly created or updated change. */
export async function expectChangeMetadata(
  marker: Locator,
  createdAt: Date,
  updatedAt = createdAt,
) {
  await expect(marker).toHaveAttribute("data-user-id", MOCK_USER.id);
  await expect(marker).toHaveAttribute("data-user-name", MOCK_USER.name);
  await expect(marker).toHaveAttribute("data-timestamp", createdAt.toISOString());
  await expect(marker).toHaveAttribute("data-last-change-timestamp", updatedAt.toISOString());
}

/** Verifies that two separate edits each received their own non-empty ID. */
export async function expectDistinctChanges(markers: Locator) {
  await expect(markers).toHaveCount(2);
  const firstId = await getChangeId(markers.first());
  expect(await getChangeId(markers.last())).not.toBe(firstId);
}

/**
 * Reads the text with every change of one type left out: omitting deletions gives the accepted
 * text, omitting insertions the original.
 */
export async function textWithout(locator: Locator, type: ChangeType) {
  return locator.evaluate((element, selector) => {
    const clone = element.cloneNode(true);
    if (!(clone instanceof Element)) {
      throw new Error("Expected an element");
    }
    for (const marker of clone.querySelectorAll(selector)) {
      marker.remove();
    }
    return clone.textContent;
  }, markerSelector(type));
}
