/**
 * @file renderProgram.js
 * @description Compiled render-program instantiation and initial fragment mounting.
 *
 * Extracted from AvenxComponent.#renderProgram() while keeping the hot
 * `#templateInstance.refresh()` path inline on the component.
 */

import { TemplateInstance } from '../../renderer/program/TemplateInstance.js';
import { AvenxErrorCodes, formatMessage } from '../AvenxError.js';
import { logger } from '../AvenxLogger.js';
import { syncSelectElements } from './formValidation.js';
import { captureSlotFallbacks } from './slots.js';

/**
 * Instantiates a `TemplateInstance` for a compiled render program and checks usability.
 * Logs `AVX_R08` when the skeleton cannot be prepared in the current DOM environment.
 * @param {object} program - Compiled render program.
 * @param {object} templateOpts - `TemplateInstance` options object.
 * @param {string} ownerName - Component constructor name.
 * @param {object} logContext - Component `$logContext`.
 * @returns {{ usable: boolean, instance: TemplateInstance|null, failureReason: string|null }}
 */
export function createProgramInstance(program, templateOpts, ownerName, logContext) {
  const instance = new TemplateInstance(program, templateOpts);

  if (!instance.usable) {
    logger.warn(
      formatMessage(
        AvenxErrorCodes.TEMPLATE_RENDER_ERROR,
        'compiled template',
        'compiled template could not be prepared; falling back to the string renderer',
        ownerName,
        '',
      ),
      logContext,
    );
    return { usable: false, instance: null, failureReason: instance.failureReason };
  }

  return { usable: true, instance, failureReason: null };
}

/**
 * Creates the initial compiled DOM fragment, mounts it, syncs selects,
 * captures/fills slots, invalidates refs, and binds delegated events.
 * @param {Element} element - Component host element.
 * @param {TemplateInstance} instance - Usable TemplateInstance.
 * @param {object} callbacks - Component DOM wiring callbacks.
 * @param {Function} callbacks.fillSlots
 * @param {Function} callbacks.invalidateRefs
 * @param {Function} callbacks.bindEvents
 */
export function mountProgramFragment(element, instance, { fillSlots, invalidateRefs, bindEvents }) {
  // Bindings run while the fragment is still detached, so the document
  // never sees the skeleton with its values missing.
  const fragment = instance.create();

  try {
    element.innerHTML = '';
    element.appendChild(fragment);
    instance.runAppearTransitions();

    syncSelectElements(element);
    captureSlotFallbacks(element);
    fillSlots();
    invalidateRefs();
    bindEvents(element);
  } catch (error) {
    instance.dispose();
    throw error;
  }
}
