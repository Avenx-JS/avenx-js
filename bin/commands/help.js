import { bold, cyan, green, gray } from '../colors.js';

/**
 * Prints the help message with available commands to the console.
 */
export function printHelp() {
  console.log(`
${bold(cyan('Avenx-JS CLI'))}
${bold('Usage:')} ${green('avenx')} ${gray('<command> [type] [name]')}

${bold(cyan('Commands:'))}
  ${green('init [name]')}               ${gray('Initialize a new Avenx project here, or in a new ./<name> directory')}
  ${green('generate component <name>')} ${gray('Generate a new component (alias: g)')}
  ${green('generate page <name>')}      ${gray('Generate a new page; --with-test adds a test (alias: g p)')}
  ${green('generate bridge <name>')}    ${gray('Generate a new shared reactive bridge')}
  ${green('generate guard <name>')}     ${gray('Generate a new route guard')}
  ${green('generate test [<kind>] <name>')} ${gray('Add a colocated test to an existing component, page, bridge or guard; specify kind to disambiguate')}
  ${green('destroy component <name>')}  ${gray('Delete a component and its registrations (alias: d)')}
  ${green('destroy page <name>')}       ${gray('Delete a page (alias: d p)')}
  ${green('destroy bridge <name>')}     ${gray('Delete a shared reactive bridge')}
  ${green('destroy guard <name>')}      ${gray('Delete a route guard')}
  ${green('add <plugin>')}              ${gray('Install an official plugin and wire it into the app (persistence, charts, i18n)')}
  ${green('build (b)')}                 ${gray('Build for production: minified runtime, optimized output')}
  ${green('clean')}                     ${gray('Clear build output directory (--dry-run previews without deleting)')}
  ${green('check [paths...] (lint)')}   ${gray('Validate templates (or specific files/directories) without building')}
  ${green('doctor')}                    ${gray('Diagnose project health; --fix repairs scaffold files, --dry-run previews, --json reports')}
  ${green('env')}                       ${gray('Print and validate active environment variables')}
  ${green('explain <CODE|--list>')}     ${gray('Explain a compiler/runtime error or warning code, or list them all')}
  ${green('inspect (i)')}               ${gray('Inspect project route and component hierarchy')}
  ${green('stats (s)')}                 ${gray('Display component & bundle footprint metrics')}
  ${green('atlas')}                     ${gray("Show the compiler's semantic map of the application")}
  ${green('atlas diff <baseline>')}     ${gray('Compare the application model against a baseline artifact')}
  ${green('impact <symbol|path>')}      ${gray('What can be affected if this changes')}
  ${green('why <symbol|path>')}         ${gray('Where this value comes from')}
  ${green('trace list (ls)')}           ${gray('List recorded causal traces (default for bare "avenx trace")')}
  ${green('trace view (show) <id|latest>')} ${gray('Print a trace as a causal tree: event to DOM patch')}
  ${green('trace export <id|latest>')}  ${gray('Turn a recorded trace into a regression test')}
  ${green('trace diff <a> <b>')}        ${gray('Compare trace ids, latest, or exported .trace.json files')}
  ${green('trace prune (clean)')}       ${gray('Remove stored traces')}
  ${green('serve [port]')}              ${gray('Start dev server with hot-reload (default: 3000)')}
  ${green('watch (w)')}                 ${gray('Watch for file changes and rebuild automatically')}
  ${green('format')}                    ${gray('Format project files using Prettier (--dry-run lists, --check fails if unformatted)')}
  ${green('help')}                      ${gray('Show this help message')}
  
${bold(cyan('Options:'))}
  ${green('--layout <blank|routing>')}  ${gray('Specify project layout template for init (default: blank)')}
  ${green('--style <none|sass|...>')}   ${gray('Specify CSS preprocessor for init (none, sass, less, postcss)')}
  ${green('--git')}                     ${gray('After init, create a git repository and make the first commit')}
  ${green('--yes, -y')}                 ${gray('Skip the "init" wizard and take the defaults (none, blank)')}
  ${green('--interactive, -i')}         ${gray('Run the "init" wizard even when stdin or stdout is not a TTY')}
  ${green('--dev')}                     ${gray('Build for development: readable runtime, inline CSS source maps')}
  ${green('--prod')}                    ${gray('Build for production (the default for "build")')}
  ${green('--csp-strict')}              ${gray("Refuse any output needing 'unsafe-eval', in development builds too")}
  ${green('--code-splitting, --split')} ${gray('Emit each page as its own chunk in <distDir>/pages/ ("build" only)')}
  ${green('--dry-run, -d')}             ${gray('Preview actions without writing or deleting any files')}
  ${green('--force, -f')}               ${gray('Force overwrite existing files during scaffold generation; with "check --fix", do not ask first')}
  ${green('--with-test')}               ${gray('Generate a colocated unit test file alongside the component or page')}
  ${green('--no-test')}                 ${gray('Skip generating unit test files')}
  ${green('--no-style')}                ${gray('Skip the stylesheet of a generated component or page')}
  ${green('--template, -t <name>')}     ${gray('Use a custom scaffold template for code generation')}
  ${green('--dir <path>')}              ${gray('generate/destroy: put a component, bridge or guard in <path>, inside srcDir')}
  ${green('--json, -j')}                ${gray('Machine-readable output for check, doctor, stats, atlas, atlas diff, impact, why, explain, inspect, env, trace list, trace view and trace diff (explain: --json only, with --list too; trace: list, view and diff only)')}
  ${green('--list')}                    ${gray('explain: list every code with severity, category and whether warnings can configure it; add: list the official plugins')}
  ${green('--category <name>')}         ${gray('explain --list: keep only one category (compiler, runtime, styling, routing, accessibility, environment)')}
  ${green('--search <text>')}           ${gray('explain --list: search code, name and summary (case-insensitive)')}
  ${green('--severity <level>')}        ${gray('explain --list: keep only one severity (error or warning)')}
  ${green('--configurable')}            ${gray('explain --list: keep only configurable warning codes')}
  ${green('--fixable')}                 ${gray('explain --list: keep only codes "check --fix" can correct')}
  ${green('--depth=<n>')}               ${gray('How many hops "impact" and "why" follow (default: 12)')}
  ${green('--watch, -w')}               ${gray('Watch project component files for continuous template linting')}
  ${green('--max-warnings <n>')}        ${gray('Fail "check" (exit 2) when warnings exceed n (--max-warnings 0 fails on any warning)')}
  ${green('--strict, --strict-a11y')}   ${gray('Fail "check" on accessibility warnings')}
  ${green('--sarif')}                   ${gray('Emit SARIF 2.1.0 from "check" for code scanning annotations')}
  ${green('--fix')}                     ${gray('"check": correct what has one right answer, then report the rest (--dry-run prints a diff)')}
  ${green('--staged')}                  ${gray('"check" and "format" read only the files staged in Git')}
  ${green('--changed[=<ref>]')}         ${gray('"check" and "format" read only files changed against the upstream or <ref>, committed or not')}
  ${green('--save [file]')}             ${gray('Save built asset sizes with "stats" (default: .avenx/size-baseline.json)')}
  ${green('--build')}                   ${gray('With "stats --save", build first without checking growth budgets, to accept an increase')}
  ${green('--compare [file]')}          ${gray('Compare built asset sizes against a saved baseline')}
  ${green('--max-increase <n%>')}       ${gray('Fail "stats --compare" if total raw, minified or gzip growth exceeds n%')}
  ${green('--top <n>')}                 ${gray('Show only the n largest units in "stats" and say how many were left out')}
  ${green('--sort <metric>')}           ${gray('Rank "stats" by file, template, css or state (default: file)')}
  ${green('--no-color')}                ${gray('Disable colored output (the NO_COLOR variable is honored too)')}
  ${green('--quiet, -q')}               ${gray('Suppress build/check progress while keeping warnings and errors')}
  ${green('--port, -p <port>')}         ${gray('Port for "serve" (else a bare port arg, then PORT, config server.port, 3000)')}
  ${green('--host, -h <host>')}         ${gray('Host for "serve" to bind (default: localhost)')}
  ${green('--open, -o [path]')}         ${gray('Open a browser when "serve" starts, at the given path')}
  ${green('--https')}                   ${gray('Serve HTTPS (requires a certificate and key)')}
  ${green('--cert <file>, --key <file>')} ${gray('Development TLS certificate and private key')}
  ${green('--no-live-reload')}          ${gray('Disable live reload while serving')}
  ${green('--no-error-overlay')}        ${gray('Do not show build diagnostics as a browser overlay while serving')}
  ${green('--trace')}                   ${gray('Record a causal trace while serving (dev only, off by default)')}
  ${green('--roots=<n>')}               ${gray('Show only the first n causal roots in "trace view"')}
  ${green('--filter <text>')}           ${gray('"trace view": keep the branches whose lines contain the text (any case)')}
  ${green('--component <name>')}        ${gray('"trace view": keep the branches with nodes of one component')}
  ${green('--fail-on-change')}          ${gray('Exit with status 1 when "trace diff" or "atlas diff" finds a change')}
  ${green('--out, -o <file>')}          ${gray('Output file for "trace export", Atlas/query graphs or "check --sarif"')}
  ${green('--graph --format <type>')}   ${gray('Draw atlas, impact, why or inspect as mermaid (default) or dot')}
  ${green('--kinds <list>')}            ${gray('Graph node kinds; atlas defaults to architecture, inspect to hierarchy, impact/why to all')}
  ${green('--focus <symbol>')}          ${gray('Bound an Atlas graph around a symbol, with --depth <n>')}
  ${green('--keep=<n>, --all')}         ${gray('How much "trace prune" removes')}
  ${green('--help')}                    ${gray('Show this help for any command, before it runs')}
  ${green('--version, -v')}             ${gray('Output the current version')}
    `);
}
