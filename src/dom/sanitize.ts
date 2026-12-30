import createDOMPurify, { type Config } from "dompurify";
import type { DocumentWindow } from "~/types/dom";

/**
 * Creates a per-window DOMPurify cache so independent callers never share mutable `setConfig()`
 * state.
 *
 * @param config - Optional fixed configuration applied once when creating each instance.
 * @returns A getter returning a supported DOMPurify instance for the given window.
 * @throws Error if DOMPurify is not supported in the given window.
 */
export function createPurifierCache(config?: Config) {
  const purifiers = new WeakMap<Window, ReturnType<typeof createDOMPurify>>();

  return (view: DocumentWindow) => {
    const existing = purifiers.get(view);
    if (existing) {
      return existing;
    }
    const purifier = createDOMPurify(view);
    if (!purifier.isSupported) {
      throw new Error("DOMPurify is not supported in this document window");
    }
    if (config) {
      purifier.setConfig(config);
    }
    purifiers.set(view, purifier);
    return purifier;
  };
}
