/**
 * @file checkAccessibility.test.js
 * @description System tests for `avenx check` static accessibility rule validation,
 * backward-compatibility exit codes, --json output, and severity overrides.
 */

import fs from 'fs';
import os from 'os';
import path from 'path';
import assert from 'assert';
import { spawnSync } from 'child_process';
import { fileURLToPath } from 'url';
import { A11Y_WARNING_CODES } from '../../lib/core/diagnostics/accessibilityRules.js';
import { getDiagnostic } from '../../lib/core/diagnostics/catalogue.js';
import { ESLint } from 'eslint';
import avenxTemplateParser from '../../lib/core/tooling/avenxTemplateParser.js';
import { templateAccessibilityRule } from '../../lib/core/tooling/eslintAccessibility.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BIN_PATH = path.join(__dirname, '../../bin/avenx.js');

const root = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'avenx-check-a11y-'));

function avenx(args) {
  const res = spawnSync(process.execPath, [BIN_PATH, ...args], {
    cwd: root,
    encoding: 'utf8',
    env: { ...process.env, NO_COLOR: '1' },
  });
  return { status: res.status, output: (res.stdout || '') + (res.stderr || '') };
}

function page(template) {
  fs.writeFileSync(path.join(root, 'src/pages/home.page.js'), template);
  fs.writeFileSync(path.join(root, 'src/pages/home.page.css'), '');
}

function writeConfig(config) {
  fs.writeFileSync(path.join(root, 'avenx.config.json'), JSON.stringify(config, null, 2));
}

try {
  console.log('🧪 Testing avenx check accessibility lint rules and exit codes...');

  assert.strictEqual(avenx(['init']).status, 0, 'init should succeed');
  assert.strictEqual(avenx(['generate', 'page', 'Home']).status, 0, 'generate should succeed');
  fs.appendFileSync(path.join(root, 'src/main.app.js'), "\napp.initRouter({ '/': 'Home' });\n");

  // 1. Accessibility warning defaults to exit code 0 (non-blocking)
  {
    page('<h1>Home</h1>\n<img src="/avatar.png">');
    const { status, output } = avenx(['check']);
    assert.strictEqual(status, 0, `accessibility warnings must not fail check by default:\n${output}`);
    assert.ok(output.includes('AVX_W65'), 'output must report AVX_W65');
    assert.ok(output.includes('alt'), 'output must mention missing alt attribute');
    console.log('  ✅ Accessibility warning exits 0 by default (non-blocking contract)');
  }

  // 2. avenx check --json includes accessibility warnings and valid: true
  {
    page('<h1>Home</h1>\n<img src="/avatar.png">');
    const { status, output } = avenx(['check', '--json']);
    assert.strictEqual(status, 0, 'avenx check --json exits 0 with only a11y warnings');

    const parsed = JSON.parse(output.slice(output.indexOf('{')));
    assert.strictEqual(parsed.valid, true, 'valid should be true when only non-blocking a11y warnings exist');
    assert.strictEqual(parsed.errorCount, 0, 'errorCount should be 0');
    assert.strictEqual(parsed.warningCount, 1, 'warningCount should be 1');
    assert.strictEqual(parsed.diagnostics.length, 1);

    const diag = parsed.diagnostics[0];
    assert.strictEqual(diag.code, 'AVX_W65');
    assert.strictEqual(diag.severity, 'warning');
    assert.ok(diag.message.includes('alt'));
    assert.ok(diag.file === 'Home' || diag.file.includes('home.page.js'), 'diag.file must identify component');
    console.log('  ✅ avenx check --json outputs valid JSON with code and location');
  }

  // 3. Dynamic attributes satisfy the check and produce 0 warnings
  {
    page('<state altText="User photo" />\n<img src="/avatar.png" alt="{{ altText }}">');
    const { status, output } = avenx(['check']);
    assert.strictEqual(status, 0);
    assert.ok(!output.includes('AVX_W65'), 'dynamic alt must satisfy check');
    console.log('  ✅ Dynamic attribute satisfies check without warning');
  }

  // 4. Escalating an a11y warning to "error" fails check with exit code 1
  {
    writeConfig({
      warnings: {
        AVX_W65: 'error',
      },
    });
    page('<h1>Home</h1>\n<img src="/avatar.png">');

    const check = avenx(['check']);
    assert.strictEqual(check.status, 1, `escalated AVX_W65 must exit 1:\n${check.output}`);
    assert.ok(check.output.includes('AVX_W65'), 'output must mention AVX_W65');

    const jsonRes = avenx(['check', '--json']);
    assert.strictEqual(jsonRes.status, 1, 'escalated AVX_W65 with --json must exit 1');
    const parsed = JSON.parse(jsonRes.output.slice(jsonRes.output.indexOf('{')));
    assert.strictEqual(parsed.valid, false);
    assert.strictEqual(parsed.errorCount, 1);
    console.log('  ✅ Escalating AVX_W65 to error causes exit code 1 and valid: false');
  }

  // 5. Silencing an a11y warning via "off"
  {
    writeConfig({
      warnings: {
        AVX_W65: 'off',
      },
    });
    page('<h1>Home</h1>\n<img src="/avatar.png">');

    const { status, output } = avenx(['check']);
    assert.strictEqual(status, 0);
    assert.ok(!output.includes('AVX_W65'), 'suppressed warning must not appear');

    const jsonRes = avenx(['check', '--json']);
    const parsed = JSON.parse(jsonRes.output.slice(jsonRes.output.indexOf('{')));
    assert.strictEqual(parsed.valid, true);
    assert.strictEqual(parsed.warningCount, 0);
    console.log('  ✅ Silencing AVX_W65 via "off" suppresses the warning');
  }

  // 6. avenx check --strict escalates a11y warnings to exit code 1
  {
    writeConfig({});
    page('<h1>Home</h1>\n<img src="/avatar.png">');

    const strictRes = avenx(['check', '--strict']);
    assert.strictEqual(strictRes.status, 1, '--strict flag must exit 1 even for non-blocking warnings');
    console.log('  ✅ avenx check --strict exits 1 on accessibility warnings');
  }

  // 7. Standard compiler warnings exit 0 by default and exit 2 with --max-warnings 0
  {
    writeConfig({});
    page('<state title="Home" />\n<h1>{{ undeclaredState }}</h1>');
    const { status, output } = avenx(['check']);
    assert.strictEqual(status, 0, `standard warning must exit 0 by default:\n${output}`);
    assert.ok(output.includes('AVX_W03'), 'standard warning must still be reported');
    const strictBudget = avenx(['check', '--max-warnings', '0']);
    assert.strictEqual(strictBudget.status, 2, `standard warning must exit 2 with --max-warnings 0:\n${strictBudget.output}`);
    console.log('  ✅ Standard compiler warnings exit 0 by default and exit 2 with --max-warnings 0');
  }

  // 8. Every accessibility rule prints its code, silencing hint and a resolvable `avenx explain` entry
  {
    writeConfig({});
    page([
      '<div>',
      '  <img src="logo.png" />',
      '  <div @click="go()">open</div>',
      '  <a>link</a>',
      '  <input type="text" autofocus />',
      '  <button></button>',
      '  <p tabindex="2" accesskey="x">tab</p>',
      '  <p role="buton">unknown role</p>',
      '  <p aria-labeledby="x">unknown attr</p>',
      '  <p aria-expanded="maybe">bad value</p>',
      '  <button aria-hidden="true">hidden</button>',
      '  <iframe src="about:blank"></iframe>',
      '  <input type="text" aria-label="search" autofocus />',
      '  <button accesskey="s">save</button>',
      '  <p aria-describedby="nowhere">dangling reference</p>',
      '  <ChartLine />',
      '</div>',
    ].join('\n'));
    const { output } = avenx(['check']);
    for (const code of A11Y_WARNING_CODES) {
      assert.ok(output.includes(`[${code}]`), `human output must carry the [${code}] code:\n${output}`);
      assert.ok(output.includes(`"warnings": { "${code}": "off" }`), `human output must carry the ${code} silencing hint:\n${output}`);
    }
    // `avenx explain` resolves each code with getDiagnostic (bin/commands/explain.js); check it in-process
    // because a CLI spawn per code is too slow on the WSL /mnt mount.
    for (const code of A11Y_WARNING_CODES) {
      const diagnostic = getDiagnostic(code);
      assert.ok(
        diagnostic && diagnostic.summary && diagnostic.causes.length > 0 && diagnostic.remedies.length > 0,
        `avenx explain must resolve ${code} with a summary, causes and remedies`,
      );
    }
    assert.ok(output.includes('Did you mean "button"?'), `human output must keep the role suggestion:\n${output}`);
    assert.ok(output.includes('Did you mean "aria-labelledby"?'), `human output must keep the attribute suggestion:\n${output}`);
    assert.ok(output.includes('Expected one of "true", "false"'), `human output must keep the expected value:\n${output}`);
    console.log('  ✅ Every accessibility rule prints its code, silencing hint and suggestions; avenx explain resolves each');
  }

  // Iframe diagnostics carry authored locations and honor warning overrides.
  {
    writeConfig({});
    page('<h1>Home</h1>\n<iframe src="about:blank"></iframe>');
    const result = avenx(['check', '--json']);
    assert.strictEqual(result.status, 0, result.output);
    const parsed = JSON.parse(result.output.slice(result.output.indexOf('{')));
    const diagnostic = parsed.diagnostics.find((item) => item.code === 'AVX_W83');
    assert.ok(diagnostic, result.output);
    assert.match(diagnostic.message, /Home/);
    assert.match(diagnostic.file, /home\.page\.js/);
    assert.strictEqual(diagnostic.line, 2);

    writeConfig({ warnings: { 'iframe-name': 'off' } });
    assert.ok(!avenx(['check']).output.includes('AVX_W83'));
    writeConfig({ warnings: { AVX_W83: 'error' } });
    assert.strictEqual(avenx(['check']).status, 1);
    writeConfig({});
    assert.strictEqual(avenx(['check', '--strict-a11y']).status, 1);

    const explained = avenx(['explain', 'AVX_W83']);
    assert.strictEqual(explained.status, 0, explained.output);
    assert.match(explained.output, /iframe/i);
  }

  // 9. Single angle brackets across CLI, --json, and ESLint parity (#2157)
  {
    writeConfig({});
    const fixture = [
      '<state n="0" />',
      '<action name="go">',
      '  n = n + 1;',
      '</action>',
      '<div>',
      '  <span @click="go()">W66 clickable span</span>',
      '  <input data-ax-bind="n" />',
      '  <p role="nonsense">W72</p>',
      '  <p aria-nonsense="x">W73</p>',
      '  <p role="checkbox" aria-checked="maybe">W74</p>',
      '  <a href="#/x" aria-hidden="true">W75</a>',
      '  <img src="x.png" />',
      '  <a>W67</a>',
      '  <button></button>',
      '  <div tabindex="5">W70</div>',
      '</div>',
    ].join('\n');

    page(fixture);

    const jsonRes = avenx(['check', '--json']);
    assert.strictEqual(jsonRes.status, 0);
    const parsed = JSON.parse(jsonRes.output.slice(jsonRes.output.indexOf('{')));

    const eslint = new ESLint({
      overrideConfigFile: true,
      overrideConfig: [
        {
          files: ['**/*.page.js'],
          languageOptions: { parser: avenxTemplateParser },
          plugins: { avenx: { rules: { 'template-accessibility': templateAccessibilityRule } } },
          rules: { 'avenx/template-accessibility': 'warn' },
        },
      ],
    });
    const [lintResult] = await eslint.lintText(fixture, {
      filePath: 'src/pages/home.page.js',
    });

    const expectedTags = {
      AVX_W66: '<span>',
      AVX_W68: '<input>',
      AVX_W72: '<p>',
      AVX_W73: '<p>',
      AVX_W74: '<p>',
      AVX_W75: '<a>',
    };

    for (const [code, tag] of Object.entries(expectedTags)) {
      const cliDiag = parsed.diagnostics.find((d) => d.code === code);
      const eslintMsg = lintResult.messages.find((m) => m.message.startsWith(`[${code}]`));

      assert.ok(cliDiag, `CLI --json must report ${code}`);
      assert.ok(eslintMsg, `ESLint must report ${code}`);
      assert.ok(cliDiag.message.includes(tag), `${code} CLI message must contain ${tag}: ${cliDiag.message}`);
      assert.ok(!cliDiag.message.includes(`<${tag}>`), `${code} CLI message must not double-wrap ${tag}: ${cliDiag.message}`);
      assert.ok(eslintMsg.message.includes(tag), `${code} ESLint message must contain ${tag}: ${eslintMsg.message}`);
      if (cliDiag.element !== undefined) {
        assert.strictEqual(cliDiag.element, tag, `${code} JSON element field must keep single brackets`);
      }
    }

    // Exact message parity between CLI --json (excluding trailing silencing hint) and ESLint
    for (const code of ['AVX_W66', 'AVX_W68', 'AVX_W72', 'AVX_W73', 'AVX_W74']) {
      const cliDiag = parsed.diagnostics.find((d) => d.code === code);
      const eslintMsg = lintResult.messages.find((m) => m.message.startsWith(`[${code}]`));
      const stripped = cliDiag.message.replace(/\s+Silence with "warnings":.*$/, '');
      const normalizedCli = stripped.startsWith(`[${code}] `) ? stripped : `[${code}] ${stripped}`;
      assert.strictEqual(normalizedCli, eslintMsg.message, `${code} CLI and ESLint messages must match`);
    }

    // Unaffected rules keep single-bracket tags
    for (const [code, tag] of Object.entries({ AVX_W65: '<img>', AVX_W67: '<a>', AVX_W69: '<button>' })) {
      const cliDiag = parsed.diagnostics.find((d) => d.code === code);
      assert.ok(cliDiag && cliDiag.message.includes(tag) && !cliDiag.message.includes(`<${tag}>`), `${code} must keep single-bracket ${tag}`);
    }

    console.log('  ✅ Single angle brackets and CLI/ESLint parity verified for all affected rules');
  }

  console.log('🎉 All avenx check accessibility system tests passed!');
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
