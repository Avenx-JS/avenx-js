import { warningSeverity } from '../../core/diagnostics/warningOptions.js';
import { logger } from '../../core/runtime/AvenxLogger.js';
import { BuildError } from '../errors/BuildError.js';
import { formatCodeFrame } from '../errors/CompilerError.js';
import { createDiagnosticRecord, pushToDiagnosticSink } from '../diagnostics/DiagnosticChannel.js';
import { matchesTargetFiles } from '../build/discovery.js';

/**
 * How many {@link withWarningsSuppressed} calls are currently running. While
 * it is above zero, {@link reportWarning} reports nothing.
 * @type {number}
 */
let suppressionDepth = 0;

/**
 * Runs `fn` without reporting any compiler warning it raises.
 *
 * For a second pass over source that has already been compiled and reported
 * once, such as `avenx stats` re-parsing each template to measure its size.
 * Without this, every diagnostic from the first pass was printed again.
 * @template T
 * @param {function(): T} fn - The work to run.
 * @returns {T} Whatever `fn` returns.
 */
export function withWarningsSuppressed(fn) {
  suppressionDepth++;
  try {
    return fn();
  } finally {
    suppressionDepth--;
  }
}

/**
 * Moves a diagnostic's location onto the file the developer wrote, while one
 * unit compiles. Set by {@link withLocationResolver}; null otherwise.
 * @type {null|function(Error): void}
 */
let locationResolver = null;

/**
 * Runs `fn` with every warning's location passed through `resolve` first.
 *
 * Template checks locate what they find in the template they were given, which
 * has had the component's declarations, imports and comments removed -- so a
 * line in it is not a line in the file. The component parser knows the file,
 * and resolves each location onto it before the diagnostic is recorded.
 * @template T
 * @param {function(Error): void} resolve - Relocates one error in place.
 * @param {function(): T} fn - The work to run.
 * @returns {T} Whatever `fn` returns.
 */
export function withLocationResolver(resolve, fn) {
  const previous = locationResolver;
  locationResolver = resolve;
  try {
    return fn();
  } finally {
    locationResolver = previous;
  }
}

/**
 * Reports a compiler warning according to configured warning severities.
 * @param {string} code - Avenx error/warning code (e.g. 'AVX_W03').
 * @param {string|Error} errOrMessage - An Error object or formatted warning message string.
 * @param {object} [config] - The application configuration object containing `warnings` overrides.
 * @param {object} [location] - Location metadata { line, column, source, filename, index, length }.
 */
export function reportWarning(code, errOrMessage, config = {}, location = null) {
  if (suppressionDepth > 0) {
    return;
  }

  const cfg = config || {};
  const warnings = cfg.warnings || {};
  const rawSeverity = warningSeverity(warnings, code);
  const severity = typeof rawSeverity === 'string' ? rawSeverity.trim().toLowerCase() : 'warn';

  if (severity === 'off' || severity === 'ignore') {
    return;
  }

  let errorObj = null;
  if (errOrMessage instanceof Error) {
    errorObj = errOrMessage;
    if (location && typeof errorObj.setLocation === 'function' && !errorObj.frame) {
      errorObj.setLocation(location);
    }
    if (locationResolver) locationResolver(errorObj);
  }

  let message = String(errOrMessage);
  if (errorObj && errorObj.message) {
    message = errorObj.message;
  } else if (typeof errOrMessage === 'string') {
    message = errOrMessage;
    if (location && location.source && location.line && location.column) {
      const frame = formatCodeFrame(location.source, location.line, location.column, location);
      if (frame && !message.includes(frame)) {
        message += `\n\n${frame}`;
      }
    }
  }

  const diagSeverity = severity === 'error' ? 'error' : 'warning';
  const record = createDiagnosticRecord(
    diagSeverity,
    code,
    errorObj || message,
    cfg,
    location,
  );

  if (cfg.targetFiles && !matchesTargetFiles(record.file, cfg.targetFiles, cfg.rootDir)) {
    return;
  }

  if (cfg.diagnostics) {
    pushToDiagnosticSink(cfg.diagnostics, record);
    if (errorObj) {
      errorObj.__avenxRecorded = true;
    }
  }

  if (severity === 'error') {
    // A check that collects every problem (`checkSource`) has the record
    // already; throwing would end the check at the first escalated warning.
    if (cfg.collectErrors && cfg.diagnostics) {
      return;
    }
    if (errorObj) {
      throw errorObj;
    }
    const buildErr = new BuildError(code, message);
    if (location) {
      buildErr.setLocation(location);
    }
    buildErr.__avenxRecorded = true;
    throw buildErr;
  }

  const isSilent =
    cfg.silent ||
    cfg.json ||
    (cfg.logging && (cfg.logging.silent || cfg.logging.level === 'silent' || cfg.logging.level === 'off'));

  if (!isSilent) {
    logger.warn(message);
  }
}

export default reportWarning;

