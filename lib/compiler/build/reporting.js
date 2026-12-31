import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import { logger } from '../../core/runtime/AvenxLogger.js';
import { AvenxErrorCodes } from '../../core/runtime/AvenxError.js';
import { NAMESPACE_GLOBAL } from '../../core/globals.js';
import { BuildError } from '../errors/index.js';
import { reportWarning } from '../utils/warningReporter.js';
import { warningSeverity } from '../../core/diagnostics/warningOptions.js';
import { getClosestKey } from '../../config.js';
import { evaluateBudgets, formatBudget, formatKb, largestContributors } from './budgets.js';
import { checkGrowth, describeGrowth, formatGrowthCheck } from './growth.js';

const BUNDLE_SIZE_WARNING_THRESHOLD_KB = 600;

/**
 * Returns the configured bundle warning threshold in KB.
 * @param {object} config - Application configuration.
 * @returns {number} The result.
 */
export function bundleSizeWarningKb(config) {
  const configured = config && config.bundleSizeWarningKb;
  return typeof configured === 'number' && configured > 0 ? configured : BUNDLE_SIZE_WARNING_THRESHOLD_KB;
}

/**
 * Reports emitted, shaken and external module counts.
 * @param {{modulesEmitted: number, modulesShaken: number, externals: number}|null} stats - Bundler statistics.
 * @returns {void} The result.
 */
export function reportBundleStats(stats) {
  if (!stats) return;
  const parts = [`${stats.modulesEmitted} modules`];
  if (stats.modulesShaken > 0) {
    parts.push(`${stats.modulesShaken} shaken out`);
  }
  if (stats.externals > 0) {
    parts.push(`${stats.externals} from node_modules`);
  }
  logger.info(`\nBundled ${parts.join(' · ')}`);
}

/**
 * Reports the emitted bundle CSP requirements.
 * @param {object} options - Build mode.
 * @param {boolean} options.cspStrict - Whether strict CSP is enabled.
 * @param {boolean} options.production - Whether the build is production.
 * @returns {void} The result.
 */
export function reportCspPosture({ cspStrict, production }) {
  const scriptSrc = cspStrict || production ? "script-src 'self'" : "script-src 'self' 'unsafe-eval'";
  logger.info(`\nContent-Security-Policy: ${scriptSrc}; style-src 'self' 'unsafe-inline'`);

  if (cspStrict) {
    logger.info(
      '  csp.strict: verified, the emitted bundle contains no eval, no Function constructor and no with-statement.',
    );
  } else if (!production) {
    logger.info(
      "  This is a development bundle: it carries the expression interpreter, which needs 'unsafe-eval'.\n" +
        '  Build with --csp-strict to leave it out and have the build check the result.',
    );
  }

  logger.info(
    '  Replace the style-src relaxation with a per-response nonce by calling\n' +
      `  ${NAMESPACE_GLOBAL}.styleMountManager.setCspNonce(nonce) before mounting the app.`,
  );
}

/**
 * Reports render fallbacks grouped by reason.
 * @param {object} options - Fallback reporting inputs.
 * @param {Array<{reason: string, name: string}>} options.renderFallbacks - Parser render fallbacks.
 * @param {object} options.config - Application configuration.
 * @returns {void} The result.
 */
export function reportRenderFallbacks({ renderFallbacks, config }) {
  const fallbacks = renderFallbacks;
  if (!fallbacks || fallbacks.length === 0) {
    return;
  }

  // Grouped by reason rather than listed per component: "eleven templates
  // contain a list" is one thing to act on, eleven lines are eleven.
  const byReason = new Map();
  for (const entry of fallbacks) {
    if (!byReason.has(entry.reason)) {
      byReason.set(entry.reason, []);
    }
    byReason.get(entry.reason).push(entry.name);
  }

  const detail = [...byReason.entries()]
    .sort((a, b) => b[1].length - a[1].length)
    .map(([reason, names]) => `  ${reason}: ${names.sort().join(', ')}`)
    .join('\n');

  reportWarning(
    AvenxErrorCodes.COMPILER_RENDER_NOT_COMPILED,
    new BuildError(AvenxErrorCodes.COMPILER_RENDER_NOT_COMPILED, fallbacks.length, detail),
    config,
  );
}

/**
 * The last line of AVX_C21, by where the refused source came from.
 *
 * A template expression or inline handler is pointed at an `<action>`, where
 * browser APIs are allowed. An action or resource body is already there and
 * runs through the same sandbox, so that advice would send it in a circle.
 * @type {{template: string, body: string}}
 */
const REFUSAL_ADVICE = {
  template:
    'Template expressions may not name restricted globals or touch __proto__, constructor or prototype. Move the logic into an <action> if it genuinely needs a browser API.',
  body:
    "Action and resource bodies may use browser APIs, but they run through the same sandbox as template expressions, so __proto__, constructor and prototype are refused there too, and so are eval and Function. Instead of one of those properties, read the value another way (a component's name is $logContext.componentName), or move that code into a plain .js module and call it from the action.",
};

/**
 * Reports expression gaps with security and strict-CSP failures taking precedence.
 * @param {object} options - Expression reporting inputs.
 * @param {Array<{name: string, filePath: (string|undefined), refusals: Array<{source: string, reason: string, body: (boolean|undefined)}>, gaps: Array<{source: string, reason: string, line: (number|undefined)}>}>} options.expressionGaps - Parser expression gaps.
 * @param {string} options.rootDir - Project root.
 * @param {boolean} options.cspStrict - Whether strict CSP is enabled.
 * @param {boolean} options.production - Whether the build is production.
 * @param {object} options.config - Application configuration.
 * @param {boolean} [options.forceWarning] - Bypass only the production expression refusal.
 * @returns {void} The result.
 */
export function reportExpressionGaps({ expressionGaps, rootDir, cspStrict, production, config, forceWarning = false }) {
  const units = expressionGaps;
  if (!units || units.length === 0) {
    return;
  }

  for (const unit of units) {
    for (const refusal of unit.refusals) {
      throw new BuildError(
        AvenxErrorCodes.COMPILER_EXPRESSION_REFUSED,
        refusal.source,
        refusal.reason,
        unit.name,
        refusal.body ? REFUSAL_ADVICE.body : REFUSAL_ADVICE.template,
      );
    }
  }

  const gaps = units.flatMap((unit) => unit.gaps.map((gap) => ({ ...gap, name: unit.name, filePath: unit.filePath })));
  if (gaps.length === 0) {
    return;
  }

  const formattedGaps = gaps
    .map((gap) => {
      const relFile = gap.filePath ? path.relative(rootDir, gap.filePath).split(path.sep).join('/') : null;
      const where = relFile ? ` ${relFile}${gap.line ? `:${gap.line}` : ''}` : '';
      return {
        gap,
        relFile,
        lineText: `  <${gap.name}>${where} ${JSON.stringify(gap.source)} - ${gap.reason}`,
      };
    })
    .sort((a, b) => a.lineText.localeCompare(b.lineText));

  const detail = formattedGaps.map((entry) => entry.lineText).join('\n');

  // A CSP-strict build refuses them in either mode. The fallback the warning
  // tolerates *is* the thing the option forbids -- interpreting a statement
  // body is what reaches the Function constructor -- so a strict build that
  // only warned would be promising a CSP posture it had already given up.
  if (cspStrict) {
    throw new BuildError(AvenxErrorCodes.COMPILER_CSP_STRICT_EXPRESSION, gaps.length, detail);
  }

  // A production bundle has no interpreter. Every one of these would throw
  // AVX_R32 when evaluated, so the build fails instead of shipping them, and
  // the warning configuration cannot silence it. A development build (and
  // `avenx check`) keeps the warning so a template being edited still reports
  // every gap as AVX_W48.
  if (!forceWarning && production) {
    throw new BuildError(AvenxErrorCodes.COMPILER_EXPRESSION_NOT_EXECUTABLE, gaps.length, detail);
  }

  const first = formattedGaps[0];
  let location = null;
  if (first && (first.relFile || first.gap.line)) {
    location = {};
    if (first.relFile) location.filename = first.relFile;
    if (typeof first.gap.line === 'number') location.line = first.gap.line;
  }

  reportWarning(
    AvenxErrorCodes.COMPILER_EXPRESSION_NOT_COMPILED,
    new BuildError(AvenxErrorCodes.COMPILER_EXPRESSION_NOT_COMPILED, gaps.length, detail),
    config,
    location,
  );
}

/**
 * Reports staged asset sizes before enforcing each asset budget.
 * @param {object} options - Staged artifacts and warning configuration.
 * @param {string} options.staging - Staging directory.
 * @param {string[]} options.files - Artifact names in emission order.
 * @param {object} options.config - Application configuration.
 * @param {string} options.traceMapFileName - Trace sidecar name.
 * @param {string} options.atlasMapFileName - Atlas sidecar name.
 * @param {string} options.compositionFileName - Composition sidecar name.
 * @param {boolean} [options.production] - False for a development build, which is not weighed against the budget.
 * @returns {void} The result.
 */
export function reportAssets({
  staging,
  files,
  config,
  traceMapFileName,
  atlasMapFileName,
  compositionFileName,
  production = true,
}) {
  logger.info('\nAsset sizes:');

  files.forEach((file) => {
    const filePath = path.join(staging, file);
    const bytes = fs.statSync(filePath).size;
    const sizeKb = bytes / 1024;

    // The transferred size is what a browser actually pays, and it is the
    // number that moved least when the bundler replaced esbuild's mangling
    // minifier with Avenx's conservative one. Reporting only the raw figure
    // would tell a developer the wrong story about their own bundle.
    const transferred =
      file.endsWith('.js') || file.endsWith('.css')
        ? ` (${(zlib.gzipSync(fs.readFileSync(filePath)).length / 1024).toFixed(2)} KB gzipped)`
        : '';

    logger.info(`${file}: ${sizeKb.toFixed(2)} KB${transferred}`);

    // The trace sidecar, the Atlas and the source maps are build artifacts,
    // not something a browser downloads on a page load, so none of them is
    // weighed against the bundle budget.
    //
    // The maps were weighed, which had two costs. A development build warns
    // by default -- bundle.js.map is larger than the bundle and always over
    // the threshold -- so AVX_W01 became noise on every `avenx serve`, and a
    // warning developers learn to scroll past is no longer a warning about
    // the bundle actually growing. And a project that escalates AVX_W01 to
    // "error", which is documented and supported, could not run a
    // development build at all: it failed on the size of a file it does not
    // ship.
    //
    // The same applies to a development build as a whole: its bundle.js carries
    // the expression interpreter, so its size says nothing about what ships.
    const isBuildArtifact =
      file === traceMapFileName || file === atlasMapFileName || file === compositionFileName || file.endsWith('.map');

    if (production && !isBuildArtifact && sizeKb > bundleSizeWarningKb(config)) {
      // Escalating AVX_W01 to an error throws from here. That happens
      // before promotion, so the size limit is enforced on output that
      // never reaches distDir.
      reportWarning(
        AvenxErrorCodes.COMPILER_BUNDLE_SIZE_EXCEEDED,
        new BuildError(
          AvenxErrorCodes.COMPILER_BUNDLE_SIZE_EXCEEDED,
          file,
          bundleSizeWarningKb(config),
          sizeKb.toFixed(2),
        ),
        config,
      );
    }
  });
}

/**
 * Reports every configured size and growth budget, and fails a production build that
 * exceeds one.
 *
 * It runs on staged output, so a build that fails here leaves distDir as the
 * last successful build wrote it.
 * @param {object} options - Emitted files and configuration.
 * @param {object} options.config - Application configuration.
 * @param {import('./budgets.js').BudgetInputs} options.inputs - The files each budget covers.
 * @param {string} options.rootDir - Project root, for the path of the size baseline.
 * @param {Map<string, string>} options.outputs - Emitted file contents.
 * @param {object} options.composition - Module composition of the main bundle.
 * @param {string} options.css - Stylesheet file name.
 * @param {Array<{file: string, bytes: number}>} options.stylesheets - Source stylesheets in the CSS.
 * @param {boolean} options.production - Whether the build is production.
 * @param {boolean} options.watch - Whether the build belongs to `serve` or `watch`.
 * @returns {void} The result.
 */
export function reportBudgets({ config, rootDir, inputs, outputs, composition, css, stylesheets, production, watch }) {
  const { results, unknownPages } = evaluateBudgets(config.budgets, inputs, (file) => outputs.get(file));

  if (results.length > 0) {
    logger.info(`\nSize budgets (raw)${production ? '' : ', not enforced in a development build'}:`);
    for (const result of results) logger.info(formatBudget(result));
  }

  const sizeOf = (file) => Buffer.byteLength(outputs.get(file), 'utf8');
  const growth = checkGrowth({ budgets: config.budgets, inputs, sizeOf, rootDir, production });
  if (growth) {
    logger.info(`\nSize growth (raw, against ${growth.baseline}):`);
    for (const line of formatGrowthCheck(growth)) logger.info(line);
  }

  const findings = unknownPages.map((key) => {
    const names = Object.keys(inputs.pages);
    const closest = getClosestKey(key, names);
    const hint = closest ? `Did you mean "${closest}"?` : `Pages: ${names.join(', ') || '(none)'}.`;
    return { text: `budgets.pages.${key} names no page, so it is not checked. ${hint}` };
  });

  // A development bundle carries the expression interpreter and is not
  // minified, so its size says nothing about what ships. The lines above report
  // it; a warning on every rebuild would only teach people to ignore AVX_W94.
  if (production) {
    for (const result of results) {
      const { name, status, bytes, gzipBytes, limitBytes, marginBytes, percent } = result;
      const measured = `${formatKb(bytes)} raw, ${formatKb(gzipBytes)} gzipped`;
      if (status === 'near') {
        findings.push({
          text: `budgets.${name} is at ${percent.toFixed(1)}%: ${measured}, ${formatKb(marginBytes)} below the ${formatKb(limitBytes)} limit.`,
        });
      } else if (status === 'over') {
        const rows = largestContributors(result, { composition, css, stylesheets }, sizeOf);
        findings.push({
          over: true,
          text:
            `budgets.${name} is exceeded: ${measured}, ${formatKb(-marginBytes)} over the ${formatKb(limitBytes)} limit.\n` +
            `  Largest contributors (raw):\n${rows.map((row) => `    ${formatKb(row.bytes).padStart(10)}  ${row.label}`).join('\n')}`,
        });
      }
    }
    // A baseline that cannot be used fails as well. Passing would turn the
    // check off for as long as nobody reads the build output.
    if (growth) findings.push(...describeGrowth(growth).map((text) => ({ over: true, text })));
  }

  // An exceeded budget is an error unless `warnings` says otherwise, because a
  // limit that only warns is the report nobody reads. A watch session and a
  // development build keep running whatever `warnings` says.
  const code = AvenxErrorCodes.COMPILER_BUNDLE_BUDGET;
  const configured = warningSeverity(config.warnings || {}, code)?.trim().toLowerCase();
  const enforced = production && !watch;
  const failures = [];
  const report = (text, severity) =>
    reportWarning(code, new BuildError(code, text), { ...config, warnings: { [code]: severity } });
  for (const { text, over } of findings) {
    const severity = configured ?? (over ? 'error' : 'warn');
    if (severity === 'error' && enforced) failures.push(text);
    else report(text, severity === 'error' ? 'warn' : severity);
  }
  // Reporting an error throws, so all of them go out as one: fixing one budget
  // must not be what reveals the next.
  if (failures.length > 0) report(failures.join('\n'), 'error');
}
