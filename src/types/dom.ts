/** A browsing-context window matching `Document.defaultView` and DOMPurify's window interface. */
export type DocumentWindow = Window & typeof globalThis;

/** A text node or element that can serve as the root of a content range. */
export type ContentNode = Text | Element;

/** A marker or detached fragment that can hold editable content. */
export type ContentContainer = HTMLElement | DocumentFragment;

/** A boundary point accepted by `Range.setStart` and `Range.setEnd`. */
export type RangePoint = [node: Node, offset: number];

/** Resolves which text node owns an offset shared by adjacent nodes. */
export type RangeEdge = "start" | "end";

/** Selected text within a single text node, between two UTF-16 offsets. */
export interface TextPart {
  text: Text;
  start: number;
  end: number;
}

/**
 * Content covered by a selection: clipped text, or an atomic element selected whole. Unlike a live
 * Range, a part adds no work to the DOM changes made while other parts are edited.
 */
export type InlinePart = TextPart | Element;

/** Fixed DOM points that retain the direction of a selection, unlike a live Range. */
export interface SavedSelection {
  anchor: RangePoint;
  focus: RangePoint;
}

/** Native selection movement used to find the next deletion boundary. */
export interface SelectionStep {
  direction: "backward" | "forward";
  unit: "word" | "lineboundary" | "paragraphboundary" | "character";
}
