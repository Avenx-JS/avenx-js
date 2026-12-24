/**
 * @file emit.js
 * @description Custom event emission helper for Avenx components.
 */

/**
 * Dispatches a custom event from a component's root element with unified defaults.
 * @param {() => Element|null} getElement - Reads the component root element.
 * @param {string} eventName - Name of the event to emit.
 * @param {object} [detail] - Event details payload.
 * @param {object} [options] - Optional CustomEvent init overrides.
 */
export function emitEvent(getElement, eventName, detail = {}, options = {}) {
  if (typeof CustomEvent === 'undefined') {
    return;
  }
  const event = new CustomEvent(eventName, {
    detail,
    bubbles: options.bubbles !== undefined ? options.bubbles : true,
    cancelable: options.cancelable !== undefined ? options.cancelable : true,
    ...options,
  });
  if (getElement()) {
    getElement().dispatchEvent(event);
  }
}
