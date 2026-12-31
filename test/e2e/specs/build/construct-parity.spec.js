import fs from 'fs';
import path from 'path';
import { CONTROL_FLOW, DIRECTIVES } from '../../../../lib/core/language/vocabulary.js';
import { RESERVED_DIRECTIVE_NAMES } from '../../../../lib/core/renderer/constants.js';
import { test, expect } from '../../support/fixtures.js';
import { APPS_DIR, REPO_ROOT } from '../../support/apps.js';

/**
 * Every documented template construct, from both bundles, compared one by one.
 *
 * The unit and integration tiers install the expression interpreter and the
 * string renderer unconditionally (see test/run-tests.js), which is what a
 * development build does and what no production bundle does. A defect that
 * exists only in the shipped arrangement is invisible there. This spec is
 * where that arrangement is exercised: the `parity` fixture is built with
 * `avenx build` and `avenx build --dev`, and each construct below is driven
 * through the same steps against each bundle.
 *
 * Three things are checked per construct:
 *
 * 1. **Content.** The steps assert particular rendered text, attributes and
 *    styles on both bundles. Agreement alone would pass two bundles that both
 *    render nothing.
 * 2. **Parity.** After the steps, the construct's section is serialised --
 *    markup, live form state, computed display and colour -- and the
 *    production snapshot must equal the development one after removing
 *    development-only source locations. Production is compared intact.
 * 3. **Nothing was interpreted.** The fixture builds with no AVX_W48 (the
 *    global setup refuses to continue otherwise), so the development bundle's
 *    interpreter should never run. A source that reaches it was not compiled
 *    and not reported: it works under `--dev` and throws AVX_R32 in
 *    production. That is how `<Component :is>` and `<transition name>` failed,
 *    and neither raised an error a test could see.
 *
 * Adding a construct: give it a `data-construct` section in the fixture and an
 * entry in CONSTRUCTS. The coverage tests at the bottom fail if the two lists
 * disagree, or if a directive module, or a block or directive of the
 * vocabulary, is neither in DIRECTIVE_CHECKS nor in EXEMPT_DIRECTIVES.
 */
const BUILDS = [
  { label: 'production', entry: 'index.html' },
  { label: 'development', entry: 'index.dev.html' },
];

// Only framework source markers qualify. A user attribute ending in
// "-loc" must still participate in the comparison.
const LOCATION_ATTRIBUTES = [...RESERVED_DIRECTIVE_NAMES]
  .filter((name) => name.endsWith('-loc'))
  .map((name) => `data-ax-${name}`);

/**
 * Serialises a construct's section into lines that can be compared.
 *
 * Attributes are sorted, whitespace in text is collapsed, and the state the
 * markup does not carry -- an input's live value, a checkbox's `checked`, an
 * option's `selected`, computed `display` and `color` -- is read from the
 * element, because that is where two-way binding and `data-ax-show` diverge
 * when they diverge.
 * @param {Element} root - The `[data-construct]` element.
 * @param {string[]} omit - Development diagnostics to exclude from this snapshot.
 * @returns {string[]} One line per element and text node.
 */
function serialise(root, omit) {
  const lines = [];
  const visit = (node, depth) => {
    const indent = '  '.repeat(depth);
    if (node.nodeType === Node.TEXT_NODE) {
      const text = node.textContent.replace(/\s+/g, ' ').trim();
      if (text) lines.push(`${indent}${JSON.stringify(text)}`);
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;

    const el = /** @type {HTMLElement} */ (node);
    const parts = [...el.attributes]
      .filter((attr) => !omit.includes(attr.name))
      .map((attr) => `${attr.name}=${JSON.stringify(attr.value)}`)
      .sort();
    const tag = el.tagName.toLowerCase();
    if (tag === 'input' || tag === 'textarea' || tag === 'select') {
      parts.push(`.value=${JSON.stringify(el.value)}`);
    }
    if (tag === 'input' && (el.type === 'checkbox' || el.type === 'radio')) {
      parts.push(`.checked=${el.checked}`);
    }
    if (tag === 'option') parts.push(`.selected=${el.selected}`);
    if (tag === 'details') parts.push(`.open=${el.open}`);
    if ('disabled' in el) parts.push(`.disabled=${el.disabled}`);
    const style = getComputedStyle(el);
    parts.push(`display:${style.display}`, `color:${style.color}`);

    lines.push(`${indent}<${tag} ${parts.join(' ')}>`);
    for (const child of el.childNodes) visit(child, depth + 1);
  };
  visit(root, 0);
  return lines;
}

/**
 * The texts of every element with a test id inside a section, in order.
 * @param {import('@playwright/test').Locator} section - The construct section.
 * @param {string} testId - The test id to collect.
 * @returns {import('@playwright/test').Locator} The matching elements.
 */
const rows = (section, testId = 'row') => section.getByTestId(testId);

/**
 * Types three characters well within one delay. The bound state holds all of
 * them, the debounced handler runs once and reads the last value, and the
 * throttled one runs for the first key and again for the last.
 * @param {{section: import('@playwright/test').Locator}} context - The construct section.
 * @returns {Promise<void>}
 */
async function typeQuickly({ section }) {
  await section.getByTestId('timing-input').pressSequentially('abc');
  await expect(section.getByTestId('timing-state')).toHaveText('abc/abc/1/2');
}

/**
 * Starts recording every class any element in a section carries, including
 * elements inserted later.
 *
 * Each record's old value is read as well as the class list, because a
 * transition can add and remove a class before the observer is called, and
 * reading only the current list would miss it.
 * @param {import('@playwright/test').Locator} section - The construct section.
 * @returns {Promise<void>}
 */
async function recordClasses(section) {
  await section.evaluate((root) => {
    const seen = new Set();
    const take = (value) => {
      for (const token of (value || '').split(/\s+/)) if (token) seen.add(token);
    };
    window.__parityClasses = seen;
    new MutationObserver((records) => {
      for (const record of records) {
        if (record.type === 'attributes') {
          take(record.oldValue);
          take(record.target.getAttribute('class'));
        }
        for (const node of record.addedNodes || []) {
          if (node.nodeType === Node.ELEMENT_NODE) take(node.getAttribute('class'));
        }
      }
    }).observe(root, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['class'],
      attributeOldValue: true,
    });
  });
}

/**
 * The classes recorded since `recordClasses` was called.
 * @param {import('@playwright/test').Page} page - The page.
 * @returns {Promise<string[]>} Every class token seen.
 */
const recordedClasses = (page) => page.evaluate(() => [...(window.__parityClasses || [])]);

/**
 * A custom element receives the array itself, is told when it changes in place and not
 * otherwise, and returns the same object in `event.detail`. One that is defined after the
 * page rendered catches up.
 * @param {{page: import('@playwright/test').Page, section: import('@playwright/test').Locator}} context - The page and section.
 */
async function bindProperties({ page, section }) {
  const list = section.getByTestId('list');
  const late = section.getByTestId('late');
  await expect(list.getByRole('button')).toHaveText(['first', 'second']);
  await expect(late.getByRole('button')).toHaveCount(0);

  await list.getByRole('button', { name: 'first' }).click();
  await expect(section.getByTestId('picked')).toHaveText('first');
  await expect(section.getByTestId('same')).toHaveText('true');
  // The click rendered the page again. The rows are the same, so nothing was assigned.
  await expect(list).toHaveAttribute('data-writes', '1');

  await section.getByTestId('add-row').click();
  await expect(list.getByRole('button')).toHaveText(['first', 'second', 'third']);
  await expect(list).toHaveAttribute('data-writes', '2');
  await expect(section.getByTestId('row-list')).toHaveText(['first', 'second', 'third']);

  await page.evaluate(() => window.defineLateList());
  await expect(late.getByRole('button')).toHaveText(['first', 'second', 'third']);
  await expect(late).toHaveAttribute('data-writes', '1');
}

/**
 * A bound input keeps the author's own `@input`, which reads the new value. A
 * form reset writes the state back without running it.
 * @param {{section: import('@playwright/test').Locator}} context - The form.
 */
async function listenOnBoundInput({ section }) {
  const heard = section.getByTestId('heard');
  await expect(heard).toHaveText('Ada/');
  await section.getByLabel('Name').fill('Grace');
  await expect(heard).toHaveText('Grace/Grace');
  await section.getByRole('button', { name: 'Reset' }).click();
  await expect(heard).toHaveText('Ada/Grace');
}

/**
 * Exercise the same edits on a compiled page and on the string renderer.
 * @param {{section: import('@playwright/test').Locator}} context - The editable and its peer.
 */
async function editText({ section }) {
  const heading = section.locator('h2');
  const peer = section.locator('input');
  await expect(heading).toHaveText('Ada');
  await heading.focus();
  // End can leave the caret at the start in Firefox and WebKit on macOS.
  // Set the starting position once, then let the browser handle every edit.
  await heading.evaluate((element) => window.getSelection().collapse(element.firstChild, element.textContent.length));
  await heading.press('a');
  await expect(peer).toHaveValue('Adaa');
  expect(await heading.evaluate(() => window.getSelection().anchorOffset)).toBe(4);
  // Move back three characters to offset 1 (Home scrolls scrollable pages on macOS instead of moving the caret).
  for (let i = 0; i < 3; i += 1) {
    await heading.press('ArrowLeft');
  }
  await heading.press('b');
  await expect(peer).toHaveValue('Abdaa');
  expect(await heading.evaluate(() => window.getSelection().anchorOffset)).toBe(2);
  await heading.press('c');
  await expect(peer).toHaveValue('Abcdaa');

  // The browser can replace the text node when the user clears the field.
  await heading.fill('');
  await expect(peer).toHaveValue('');

  // Dispatch from the peer without taking focus from the editable.
  await peer.evaluate((input) => {
    input.value = '<b>Grace</b>';
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await expect(heading).toBeFocused();
  await expect(heading).toHaveText('<b>Grace</b>');
  await expect(heading.locator('b')).toHaveCount(0);
}

/**
 * Leaves the page through the router, which unmounts the owner of its
 * portals, and comes back. `<body>` outlives the page, so portalled content
 * that was not removed with its owner would still be in it.
 * @param {import('@playwright/test').Page} page - The page.
 * @returns {Promise<void>}
 */
async function unmountPortalOwner(page) {
  const inBody = page.locator('body > [data-testid="portalled-to-body"]');
  const { hash } = new URL(page.url());
  const go = (route) =>
    page.evaluate((to) => {
      window.location.hash = to;
    }, route);
  // Right on the first load as well, not only after coming back.
  await expect(page.getByTestId('portal-target').getByTestId('portalled')).toHaveCount(1);
  await expect(inBody).toHaveCount(1);
  await go('#/forms');
  await expect(page.getByTestId('heading')).toHaveText('Forms');
  await expect(page.getByTestId('portalled-to-body')).toHaveCount(0);
  await go(hash);
  await expect(inBody).toHaveCount(1);
}

/**
 * Each construct: the route it lives on, and the steps that assert on it.
 *
 * `knownGap` pins a construct that does not work today, in either build, under
 * `test.fail()`. The README's rule applies: a pinned gap turns the run red the
 * moment it starts passing, which is how a fix gets noticed.
 * @type {Object<string, {hash: string, knownGap?: string, steps: function({page: import('@playwright/test').Page, section: import('@playwright/test').Locator}): Promise<void>}>}
 */
const CONSTRUCTS = {
  // ---- Text and attributes (#/, compiled to a render program) -------------
  interpolation: {
    hash: '',
    async steps({ page, section }) {
      await expect(section.getByTestId('value')).toHaveText('Hello Ada');
      await expect(section.getByTestId('expression')).toHaveText('6 / first');
      // Escaped: the markup arrives as text, not as an element.
      await expect(section.getByTestId('escaped')).toHaveText('<em>raw</em>');
      await expect(section.getByTestId('escaped').locator('em')).toHaveCount(0);
      await page.getByTestId('change').click();
      await expect(section.getByTestId('value')).toHaveText('Hello Grace');
      await expect(section.getByTestId('expression')).toHaveText('10 / second');
      await expect(section.getByTestId('escaped')).toHaveText('<strong>raw again</strong>');
    },
  },
  'raw-interpolation': {
    hash: '',
    async steps({ page, section }) {
      await expect(section.getByTestId('raw').locator('em')).toHaveText('raw');
      await page.getByTestId('change').click();
      await expect(section.getByTestId('raw').locator('strong')).toHaveText('raw again');
      await expect(section.getByTestId('raw').locator('em')).toHaveCount(0);
    },
  },
  'boolean-attributes': {
    hash: '',
    async steps({ page, section }) {
      await expect(section.getByTestId('locked')).toBeDisabled();
      await expect(section.getByTestId('details')).not.toHaveAttribute('open');
      await expect(section.getByTestId('readonly')).not.toBeEditable();
      await page.getByTestId('change').click();
      await expect(section.getByTestId('locked')).toBeEnabled();
      await expect(section.getByTestId('details')).toHaveAttribute('open');
      await expect(section.getByTestId('readonly')).toBeEditable();
    },
  },
  show: {
    hash: '',
    async steps({ page, section }) {
      await expect(section.getByTestId('shown')).toBeHidden();
      await expect(section.getByTestId('flex')).toHaveCSS('display', 'flex');
      await page.getByTestId('change').click();
      await expect(section.getByTestId('shown')).toBeVisible();
      await expect(section.getByTestId('flex')).toBeHidden();
    },
  },
  class: {
    hash: '',
    async steps({ page, section }) {
      await expect(section.getByTestId('class-string')).toHaveClass('base theme-a');
      await expect(section.getByTestId('class-object')).toHaveClass('base idle');
      await page.getByTestId('change').click();
      await expect(section.getByTestId('class-string')).toHaveClass('base theme-b');
      await expect(section.getByTestId('class-object')).toHaveClass('base active');
    },
  },
  style: {
    hash: '',
    async steps({ page, section }) {
      await expect(section.getByTestId('styled')).toHaveCSS('color', 'rgb(255, 0, 0)');
      await expect(section.getByTestId('styled')).toHaveCSS('font-weight', '400');
      await page.getByTestId('change').click();
      await expect(section.getByTestId('styled')).toHaveCSS('color', 'rgb(0, 0, 255)');
      await expect(section.getByTestId('styled')).toHaveCSS('font-weight', '700');
    },
  },
  html: {
    hash: '',
    async steps({ page, section }) {
      await expect(section.getByTestId('html').locator('b')).toHaveText('bold');
      await expect(section.getByTestId('html').locator('script')).toHaveCount(0);
      expect(await page.evaluate(() => window.__parityXss)).toBeUndefined();
      await page.getByTestId('change').click();
      await expect(section.getByTestId('html').locator('i')).toHaveText('italic');
    },
  },
  svg: {
    hash: '',
    async steps({ page, section }) {
      const circle = section.getByTestId('circle');
      // An SVG element created in the HTML namespace is inert: it has no
      // geometry and draws nothing, while the markup looks right.
      expect(await circle.evaluate((el) => el.namespaceURI)).toBe('http://www.w3.org/2000/svg');
      await expect(circle).toHaveAttribute('r', '10');
      await page.getByTestId('change').click();
      await expect(circle).toHaveAttribute('r', '30');
      expect(await circle.evaluate((el) => el.r.baseVal.value)).toBe(30);
    },
  },

  // ---- Control flow (#/control) --------------------------------------------
  'if-chain': {
    hash: '#/control',
    async steps({ page, section }) {
      await expect(section.getByTestId('branch')).toHaveText('none');
      await page.getByTestId('inc').click();
      await expect(section.getByTestId('branch')).toHaveText('one');
      await page.getByTestId('inc').click();
      await expect(section.getByTestId('branch')).toHaveText('many 2');
      await expect(section.getByTestId('after-if')).toHaveText('after the chain');
    },
  },
  'for-array': {
    hash: '#/control',
    async steps({ page, section }) {
      await expect(rows(section)).toHaveText(['0:one', '1:two']);
      await page.getByTestId('reorder').click();
      await expect(rows(section)).toHaveText(['0:two', '1:three', '2:one']);
      await page.getByTestId('empty').click();
      await expect(rows(section)).toHaveCount(0);
      await expect(rows(section, 'row-empty')).toHaveText('no items');
    },
  },
  'for-object': {
    hash: '#/control',
    async steps({ page, section }) {
      await expect(rows(section)).toHaveText(['theme=dark', 'size=large']);
      await page.getByTestId('reorder').click();
      await expect(rows(section)).toHaveText(['theme=light', 'size=large', 'density=compact']);
      await page.getByTestId('empty').click();
      await expect(rows(section, 'row-empty')).toHaveText('no settings');
    },
  },
  'for-map': {
    hash: '#/control',
    async steps({ page, section }) {
      await expect(rows(section)).toHaveText(['alpha=1', 'beta=2']);
      await page.getByTestId('reorder').click();
      await expect(rows(section)).toHaveText(['beta=20', 'gamma=3']);
      await page.getByTestId('empty').click();
      await expect(rows(section, 'row-empty')).toHaveText('no pairs');
    },
  },
  'for-set': {
    hash: '#/control',
    async steps({ page, section }) {
      await expect(rows(section)).toHaveText(['red', 'green']);
      await page.getByTestId('reorder').click();
      await expect(rows(section)).toHaveText(['green', 'blue', 'red']);
      await page.getByTestId('empty').click();
      await expect(rows(section, 'row-empty')).toHaveText('no tags');
    },
  },
  'for-range': {
    hash: '#/control',
    async steps({ page, section }) {
      await expect(rows(section)).toHaveText(['#0', '#1', '#2']);
      await page.getByTestId('reorder').click();
      await expect(rows(section)).toHaveText(['#0', '#1', '#2', '#3', '#4']);
      await page.getByTestId('empty').click();
      await expect(rows(section, 'row-empty')).toHaveText('no range');
    },
  },
  switch: {
    hash: '#/control',
    async steps({ section }) {
      const branch = section.getByTestId('switch-branch');
      const cycle = section.getByTestId('cycle-status');
      await expect(branch).toHaveText('Idle');
      await cycle.click();
      await expect(branch).toHaveText('Finished');
      await cycle.click();
      await expect(branch).toHaveText('Finished');
      await cycle.click();
      await expect(branch).toHaveText('Other');
      await expect(section.getByTestId('after-switch')).toHaveText('after the switch');
    },
  },
  'switch-on-string-path': {
    hash: '#/string-path',
    async steps({ section }) {
      const branch = section.getByTestId('switch-branch');
      const cycle = section.getByTestId('cycle-status');
      await expect(branch).toHaveText('Idle');
      await cycle.click();
      await expect(branch).toHaveText('Finished');
      await cycle.click();
      await expect(branch).toHaveText('Finished');
      await cycle.click();
      await expect(branch).toHaveText('Other');
      await expect(section.getByTestId('after-switch')).toHaveText('after the switch');
    },
  },
  contracts: {
    hash: '#/control',
    async steps({ page, section }) {
      await expect(rows(section, 'contract')).toHaveText(['static', 'isolated 0', 'pure 0', 'deterministic 0']);
      await page.getByTestId('inc').click();
      await expect(rows(section, 'contract')).toHaveText(['static', 'isolated 1', 'pure 1', 'deterministic 1']);
    },
  },

  // ---- Forms (#/forms) -----------------------------------------------------
  editable: { hash: '#/forms', steps: editText },
  'interpolated-editable-on-string-path': { hash: '#/string-path', steps: editText },
  'editable-on-string-path': { hash: '#/string-path', steps: editText },
  'bind-with-listener': { hash: '#/forms', steps: listenOnBoundInput },
  'bind-with-listener-on-string-path': { hash: '#/string-path', steps: listenOnBoundInput },
  bind: {
    hash: '#/forms',
    async steps({ section }) {
      const bound = section.getByTestId('bound');
      const initial = {
        text: 'Ada',
        bio: 'hello',
        age: 7,
        volume: 50,
        when: '2026-11-20',
        city: 'lisbon',
        cities: ['oslo'],
        agreed: false,
        fruits: ['apple'],
        plan: 'free',
      };
      await expect(bound).toHaveText(JSON.stringify(initial));
      await expect(section.getByTestId('text')).toHaveValue('Ada');
      await expect(section.getByTestId('bio')).toHaveValue('hello');
      await expect(section.getByTestId('city')).toHaveValue('lisbon');
      await expect(section.getByTestId('fruit-apple')).toBeChecked();
      await expect(section.getByTestId('plan-free')).toBeChecked();

      await section.getByTestId('text').fill('Grace');
      await section.getByTestId('bio').fill('typed');
      await section.getByTestId('age').fill('42');
      await section.getByTestId('volume').fill('80');
      await section.getByTestId('when').fill('2027-01-02');
      await section.getByTestId('city').selectOption('berlin');
      await section.getByTestId('cities').selectOption(['berlin', 'oslo']);
      await section.getByTestId('agreed').check();
      await section.getByTestId('fruit-pear').check();
      await section.getByTestId('plan-pro').check();
      await section.getByLabel('Yearly').check();
      await expect(section.getByTestId('period')).toHaveText('"year"');

      // Numbers stay numbers, the multiple select and the checkbox group are
      // arrays, and the date input writes its string.
      await expect(bound).toHaveText(
        JSON.stringify({
          text: 'Grace',
          bio: 'typed',
          age: 42,
          volume: 80,
          when: '2027-01-02',
          city: 'berlin',
          cities: ['berlin', 'oslo'],
          agreed: true,
          fruits: ['apple', 'pear'],
          plan: 'pro',
        }),
      );

      const reset = section.getByRole('button', { name: 'Reset', exact: true });
      await expect(section.getByTestId('text')).toHaveAttribute('value', 'Ada');
      await expect(section.getByTestId('agreed')).not.toHaveAttribute('checked');
      await section.evaluate((form) => form.addEventListener('reset', (event) => event.preventDefault(), { once: true }));
      await reset.click();
      await expect(section.getByTestId('text')).toHaveValue('Grace');
      await expect(bound).toContainText('"text":"Grace"');
      await reset.click();
      await expect(bound).toHaveText(JSON.stringify(initial));
      await expect(section.getByTestId('text')).toHaveValue('Ada');
      await expect(section.getByTestId('bio')).toHaveValue('hello');
      await expect(section.getByTestId('age')).toHaveValue('7');
      await expect(section.getByTestId('city')).toHaveValue('lisbon');
      await expect(section.getByTestId('cities')).toHaveValues(['oslo']);
      await expect(section.getByTestId('agreed')).not.toBeChecked();
      await expect(section.getByTestId('fruit-pear')).not.toBeChecked();
      await expect(section.getByTestId('plan-free')).toBeChecked();
      await expect(section.getByTestId('period')).toHaveText('""');
      await expect(section.getByLabel('Yearly')).not.toBeChecked();

      await section.getByTestId('text').fill('edited again');
      await section.getByRole('button', { name: 'Write' }).click();
      await expect(section.getByTestId('text')).toHaveValue('from code');
      await section.getByRole('button', { name: 'Reset in code' }).click();
      await expect(bound).toHaveText(JSON.stringify(initial));
      await expect(section.getByTestId('text')).toHaveValue('Ada');
    },
  },

  // ---- Components (#/components) -------------------------------------------
  'nesting-and-props': {
    hash: '#/components',
    async steps({ page, section }) {
      await expect(section.getByTestId('frame-title')).toHaveText('Quarterly');
      // A grandchild: <BadgeLabel> inside <FrameCard> inside the page.
      await expect(section.getByTestId('badge-label')).toHaveText('badge: Quarterly');
      await page.getByTestId('rename').click();
      await expect(section.getByTestId('frame-title')).toHaveText('Annual');
      await expect(section.getByTestId('badge-label')).toHaveText('badge: Annual');
    },
  },
  portal: {
    hash: '#/components',
    async steps({ page, section }) {
      await unmountPortalOwner(page);
      // In the declared target, next to the owner, and nowhere else.
      const inTarget = section.getByTestId('portal-target').getByTestId('portalled');
      await expect(inTarget).toHaveText('portalled from Quarterly');
      await expect(page.getByTestId('portalled')).toHaveCount(1);
      // Still the owner's markup: a prop change reaches it there.
      await page.getByTestId('rename').click();
      await expect(inTarget).toHaveText('portalled from Annual');
      await expect(page.getByTestId('portalled-to-body')).toHaveText('in the body from Annual');
      // The owner's own <@if> takes it out of the target, and puts it back once.
      await section.getByTestId('toggle-portal').click();
      await expect(page.getByTestId('portalled')).toHaveCount(0);
      await section.getByTestId('toggle-portal').click();
      await expect(inTarget).toHaveText('portalled from Annual');
      await expect(page.getByTestId('portalled')).toHaveCount(1);
    },
  },
  'portal-on-string-path': {
    hash: '#/string-path',
    async steps({ page, section }) {
      await unmountPortalOwner(page);
      const inTarget = section.getByTestId('portal-target').getByTestId('portalled');
      await expect(inTarget).toHaveText('portalled from Ada');
      await page.getByTestId('rename').click();
      await expect(inTarget).toHaveText('portalled from Grace');
      await expect(page.getByTestId('portalled-to-body')).toHaveText('in the body from Grace');
      await expect(page.getByTestId('portalled')).toHaveCount(1);
    },
  },
  slots: {
    hash: '#/components',
    async steps({ page, section }) {
      await expect(section.getByTestId('projected-body')).toHaveText('projected into the default slot');
      await expect(section.getByTestId('projected-footer')).toHaveText('projected into the footer');
      await expect(section.getByTestId('frame-footer').first()).not.toContainText('footer fallback');
      // The <template slot="footer"> wrapper is unwrapped: both of its
      // elements are in the second card's footer, and its body falls back.
      const wrapped = section.getByTestId('frame-card').nth(1);
      await expect(wrapped.getByTestId('frame-title')).toHaveText('wrapped');
      await expect(wrapped.getByTestId('frame-footer').getByTestId('wrapped-first')).toHaveText('first wrapped');
      await expect(wrapped.getByTestId('frame-footer').getByTestId('wrapped-second')).toHaveText('second wrapped');
      await expect(wrapped.getByTestId('frame-body')).toHaveText('default fallback');
      // The fallback content of both slots, from the card with nothing projected.
      const bare = page.locator('[data-construct="nesting-and-props"]');
      await expect(bare.getByTestId('frame-body')).toHaveText('default fallback');
      await expect(bare.getByTestId('frame-footer')).toHaveText('footer fallback');
    },
  },
  'component-key': {
    hash: '#/components',
    async steps({ page, section }) {
      const drafts = section.getByTestId('draft');
      await section.getByTestId('edit').first().click();
      await section.getByTestId('edit').last().click();
      await expect(drafts).toHaveText(['Quarterly: 1 edits', 'Quarterly: 1 edits']);
      // The first card is keyed by the name and starts over. The second has a
      // fixed key and is updated in place.
      await page.getByTestId('rename').click();
      await expect(drafts).toHaveText(['Annual: 0 edits', 'Annual: 1 edits']);
      await expect(section.getByTestId('keyed-slot')).toHaveText('Annual');
      await section.getByTestId('edit').first().click();
      await expect(drafts.first()).toHaveText('Annual: 1 edits');
    },
  },
  'router-view': {
    hash: '#/shell/outlet',
    async steps({ page, section }) {
      await expect(page.getByTestId('shell-heading')).toHaveText('Shell layout');
      await expect(page.getByTestId('shell-outlet').locator('[data-construct="router-view"]')).toHaveCount(1);
      await expect(section.getByTestId('outlet-content')).toHaveText('routed into the outlet');
    },
  },

  // ---- Deferred and async (#/async) ----------------------------------------
  'defer-idle': {
    hash: '#/async',
    async steps({ section }) {
      await expect(section.getByTestId('content')).toHaveText('loaded when idle');
      await expect(section.getByTestId('placeholder')).toHaveCount(0);
    },
  },
  'defer-timer': {
    hash: '#/async',
    async steps({ section }) {
      await expect(section.getByTestId('content')).toHaveText('loaded after the timer');
      await expect(section.getByTestId('placeholder')).toHaveCount(0);
    },
  },
  'defer-interaction': {
    hash: '#/async',
    async steps({ section }) {
      await expect(section.getByTestId('placeholder')).toHaveText('interaction placeholder');
      await expect(section.getByTestId('content')).toHaveCount(0);
      // Dispatched rather than clicked: a real click moves the pointer first,
      // and `mouseenter` is an interaction trigger too, so the placeholder is
      // gone before the click lands.
      await section.getByTestId('placeholder').dispatchEvent('click');
      await expect(section.getByTestId('content')).toHaveText('loaded on interaction');
    },
  },
  'defer-expression': {
    hash: '#/async',
    async steps({ section }) {
      await expect(section.getByTestId('placeholder')).toHaveText('expression placeholder');
      await section.getByTestId('make-ready').click();
      await expect(section.getByTestId('content')).toHaveText('loaded when ready');
    },
  },
  'defer-visible': {
    hash: '#/async',
    async steps({ section }) {
      await expect(section.getByTestId('placeholder')).toHaveText('visible placeholder');
      await section.scrollIntoViewIfNeeded();
      await expect(section.getByTestId('content')).toHaveText('loaded once visible');
    },
  },
  resource: {
    hash: '#/async',
    async steps({ section }) {
      await expect(section.getByTestId('status')).toHaveText('resolved');
    },
  },
  suspense: {
    hash: '#/async',
    async steps({ section }) {
      await expect(section.getByTestId('resolved')).toHaveText('parity-quote');
      await expect(section.getByTestId('pending')).toHaveCount(0);
    },
  },
  'error-boundary': {
    hash: '#/async',
    async steps({ section }) {
      await expect(section.getByTestId('caught')).toHaveText('caught parity failure');
      await expect(section.getByTestId('unreached')).toHaveCount(0);
    },
  },
  deadlock: {
    hash: '#/async',
    async steps({ section }) {
      await expect(section.getByTestId('inside')).toHaveText('inside boundary');
      await expect(section.getByTestId('tripped')).toHaveCount(0);
    },
  },

  // ---- Motion (#/motion) ---------------------------------------------------
  transition: {
    hash: '#/motion',
    async steps({ page, section }) {
      // The class prefix is the evaluated transition name. Uncompiled, a
      // production bundle used the raw expression text and produced
      // `'fade'-enter-active`, quotes included, which no stylesheet matches.
      await recordClasses(section);
      await section.getByTestId('add-item').click();
      await expect(rows(section)).toHaveText(['first', 'added']);
      await expect
        .poll(() => recordedClasses(page))
        .toEqual(expect.arrayContaining(['fade-enter', 'fade-enter-active', 'fade-enter-to']));
      expect((await recordedClasses(page)).filter((token) => !token.startsWith('fade-'))).toEqual([]);
      // At rest before the snapshot: the enter classes are removed again.
      await expect(rows(section).nth(1)).toHaveAttribute('class', '');
    },
  },
  'transition-on-show': {
    hash: '#/motion',
    async steps({ page, section }) {
      await recordClasses(section);
      await section.getByTestId('toggle').click();
      await expect(section.getByTestId('panel')).toBeVisible();
      await expect
        .poll(() => recordedClasses(page), { timeout: 1_000 })
        .toEqual(expect.arrayContaining(['fade-enter-active']));
      // At rest before the snapshot: the enter classes are removed again.
      await expect(section.getByTestId('panel')).toHaveAttribute('class', '');
    },
  },
  'virtual-list': {
    hash: '#/motion',
    async steps({ section }) {
      await expect(rows(section, 'virtual-row').first()).toHaveText('row 0');
      const rendered = await rows(section, 'virtual-row').count();
      expect(rendered).toBeGreaterThan(0);
      expect(rendered).toBeLessThan(50);
      await section.locator('.virtual-list-viewport').evaluate((viewport) => {
        viewport.scrollTop = 4000;
        viewport.dispatchEvent(new Event('scroll'));
      });
      await expect(section.getByText('row 100', { exact: true })).toBeVisible();
      await expect(section.getByText('row 0', { exact: true })).toHaveCount(0);
    },
  },

  // ---- Constructs only the string renderer has (#/string-path) -----------
  'dynamic-attribute-names': {
    hash: '#/string-path',
    async steps({ section }) {
      // The first render only; an update is the pinned gap below.
      await expect(section.getByTestId('dynamic-attr')).toHaveAttribute('data-tone', 'warm');
    },
  },
  ref: {
    hash: '#/string-path',
    async steps({ section }) {
      await expect(section.getByTestId('ref-report')).toHaveText('unread');
      await section.getByTestId('read-ref').click();
      await expect(section.getByTestId('ref-report')).toHaveText('marked/span');
    },
  },
  validate: {
    hash: '#/string-path',
    async steps({ section }) {
      await expect(section.getByTestId('form-valid')).toHaveText('invalid');
      await section.getByTestId('username').fill('ab');
      await expect(section.getByTestId('username-error')).not.toHaveText('no error');
      await expect(section.getByTestId('form-valid')).toHaveText('invalid');
      await section.getByTestId('username').fill('abcd');
      await expect(section.getByTestId('username-error')).toHaveText('no error');
      await expect(section.getByTestId('form-valid')).toHaveText('valid');
      await section.getByLabel('Details').fill('edited');
      await section.getByLabel('Opt in').uncheck();
      await section.getByLabel('Location').selectOption('a');
      await section.getByLabel('Monthly').check();
      await expect(section.getByTestId('period')).toHaveText('"month"');
      await expect(section.getByTestId('more-state')).toHaveText('edited/false/a');
      await section.getByRole('button', { name: 'Reset' }).click();
      await expect(section.getByTestId('username')).toHaveValue('');
      await expect(section.getByTestId('name-state')).toBeEmpty();
      await expect(section.getByTestId('more-state')).toHaveText('typed before mount/true/b');
      await expect(section.getByLabel('Details')).toHaveValue('typed before mount');
      await expect(section.getByLabel('Opt in')).toBeChecked();
      await expect(section.getByLabel('Location')).toHaveValue('b');
      await expect(section.getByTestId('period')).toHaveText('null');
      await expect(section.getByLabel('Monthly')).not.toBeChecked();
      await expect(section.getByTestId('username-error')).not.toHaveText('no error');
      await expect(section.getByTestId('form-valid')).toHaveText('invalid');
    },
  },
  'scoped-slot': {
    hash: '#/string-path',
    async steps({ section }) {
      await expect(section.getByTestId('scoped-row')).toHaveText('first x2');
      await expect(section.getByTestId('scoped-fallback')).toHaveText('no template for first');
      await section.getByTestId('scoped-bump').first().click();
      await expect(section.getByTestId('scoped-row')).toHaveText('second x3');
    },
  },
  'prop-binding': { hash: '#/components', steps: bindProperties },
  'prop-binding-on-string-path': { hash: '#/string-path', steps: bindProperties },
  'dynamic-component': {
    hash: '#/string-path',
    async steps({ page, section }) {
      const quoted = section.getByTestId('quoted-dynamic');
      await expect(section.getByTestId('profile-card').first()).toHaveText('Profile for Ada');
      await expect(quoted.getByTestId('profile-card')).toHaveText('Profile for Ada');
      await page.getByTestId('show-settings').click();
      await expect(section.getByTestId('settings-card').first()).toHaveText('Settings for Ada');
      await expect(quoted.getByTestId('settings-card')).toHaveText('Settings for Ada');
      await expect(section.getByTestId('profile-card')).toHaveCount(0);
      await page.getByTestId('rename').click();
      await expect(section.getByTestId('settings-card').first()).toHaveText('Settings for Grace');
      await expect(quoted.getByTestId('settings-card')).toHaveText('Settings for Grace');
    },
  },
  'component-key-on-string-path': {
    hash: '#/string-path',
    async steps({ page, section }) {
      const drafts = section.getByTestId('draft');
      await section.getByTestId('edit').first().click();
      await section.getByTestId('edit').last().click();
      await expect(drafts).toHaveText(['Ada: 1 edits', 'Ada: 1 edits']);
      // The first card is keyed by the name and starts over. The second has a
      // fixed key and is updated in place.
      await page.getByTestId('rename').click();
      await expect(drafts).toHaveText(['Grace: 0 edits', 'Grace: 1 edits']);
      await expect(section.getByTestId('keyed-slot')).toHaveText('Grace');
      await section.getByTestId('edit').first().click();
      await expect(drafts.first()).toHaveText('Grace: 1 edits');
    },
  },

  // ---- Known gaps of the string renderer (#/string-path) -----------------
  //
  // Each of these works on a compiled page and fails here, identically in both
  // builds: they are not parity defects, which is why the comparison above
  // could not have found them, and the content assertions did.
  'dynamic-attribute-update': {
    hash: '#/string-path',
    async steps({ page, section }) {
      await expect(section.getByTestId('dynamic-attr')).toHaveAttribute('data-tone', 'warm');
      await page.getByTestId('change').click();
      await expect(section.getByTestId('dynamic-attr')).toHaveAttribute('data-tone', 'cool', { timeout: 1_000 });
    },
  },
  'style-on-string-path': {
    hash: '#/string-path',
    knownGap:
      'data-ax-style is a render-program op the string renderer does not implement: in a template that falls back ' +
      '(AVX_W47) the attribute is interpolated to "[object Object]" and no style is applied, in either build.',
    async steps({ page, section }) {
      await expect(section.getByTestId('styled')).toHaveCSS('color', 'rgb(255, 0, 0)', { timeout: 1_000 });
      await page.getByTestId('change').click();
      await expect(section.getByTestId('styled')).toHaveCSS('color', 'rgb(0, 0, 255)', { timeout: 1_000 });
    },
  },
  'textarea-on-string-path': {
    hash: '#/string-path',
    async steps({ section }) {
      await expect(section.getByTestId('note')).toHaveValue('typed before mount', { timeout: 1_000 });
    },
  },
  'template-slot-on-string-path': {
    hash: '#/string-path',
    async steps({ section }) {
      await expect(section.getByTestId('wrapped-first')).toBeVisible({ timeout: 1_000 });
    },
  },
  'event-outside': {
    hash: '',
    async steps({ section }) {
      await expect(section.getByTestId('outside-state')).toHaveText('closed/0');
      await section.getByTestId('outside-open').click();
      await expect(section.getByTestId('outside-state')).toHaveText('open/0');
      await section.getByTestId('outside-inside').click();
      await expect(section.getByTestId('outside-state')).toHaveText('open/0');
      await section.getByTestId('outside-other').click();
      await expect(section.getByTestId('outside-state')).toHaveText('closed/1');
    },
  },
  'event-outside-on-string-path': {
    hash: '#/string-path',
    async steps({ section }) {
      await expect(section.getByTestId('outside-state')).toHaveText('closed/0');
      await section.getByTestId('outside-open').click();
      await expect(section.getByTestId('outside-state')).toHaveText('open/0');
      await section.getByTestId('outside-inside').click();
      await expect(section.getByTestId('outside-state')).toHaveText('open/0');
      await section.getByTestId('outside-other').click();
      await expect(section.getByTestId('outside-state')).toHaveText('closed/1');
    },
  },
  'event-timing': {
    hash: '',
    steps: typeQuickly,
  },
  'event-timing-on-string-path': {
    hash: '#/string-path',
    steps: typeQuickly,
  },
};

test.describe('every documented construct renders the same from both bundles', () => {
  for (const [name, construct] of Object.entries(CONSTRUCTS)) {
    test(name, async ({ page, app }) => {
      if (construct.knownGap) test.fail(true, construct.knownGap);

      /** @type {Object<string, string[]>} */
      const snapshots = {};
      /** @type {string[]} */
      const runtimeDiagMessages = [];
      page.on('console', (message) => {
        if (message.type() === 'warning' || message.type() === 'error') {
          const text = message.text();
          if (/AVX_W12|AVX_R32/.test(text)) {
            runtimeDiagMessages.push(text);
          }
        }
      });

      for (const build of BUILDS) {
        await test.step(`${build.label} bundle`, async () => {
          runtimeDiagMessages.length = 0;
          await app.open('parity', { entry: build.entry, hash: construct.hash });
          const section = page.locator(`[data-construct="${name}"]`);
          await expect(section, `the ${name} section did not render`).toHaveCount(1);

          await construct.steps({ page, section });
          expect(
            runtimeDiagMessages,
            `${name} (${build.label}) logged unexpected AVX_W12/AVX_R32 runtime diagnostics`,
          ).toEqual([]);
          const omit = build.label === 'development' ? LOCATION_ATTRIBUTES : [];
          snapshots[build.label] = await section.evaluate(serialise, omit);

          const interpreted = await page.evaluate(() =>
            typeof window.Avenx.interpretedSources === 'function' ? window.Avenx.interpretedSources() : null,
          );
          if (build.label === 'production') {
            // A production bundle has no interpreter at all; if one is here,
            // this is not the comparison it claims to be.
            expect(interpreted, 'the production bundle carries an expression interpreter').toBeNull();
          } else {
            expect(
              interpreted,
              'the development bundle interpreted expressions the build neither compiled nor reported as AVX_W48; ' +
                'each of these renders under --dev and throws AVX_R32 in production',
            ).toEqual([]);
          }
        });
      }

      expect(snapshots.production, `${name} renders differently in production than in development`).toEqual(
        snapshots.development,
      );
    });
  }
});

/**
 * What the framework implements, by name, each with the checks above that are
 * about it. The names come from two lists outside this suite: the modules in
 * lib/compiler/parser/directives/, and the blocks and `data-ax-*` directives
 * in lib/core/language/vocabulary.js. Neither is enough alone: `<@if>` has no
 * module, and `<transition>` is not in the vocabulary. A module stands for the
 * construct it handles, not for its own output: a page that compiles is built
 * from the template as it was before every pass except `bindDirectives`.
 *
 * The fixture and CONSTRUCTS both live in this suite, so comparing the two
 * cannot notice a directive that is in neither, as `<@portal>` once was. A new
 * name in one of those lists fails the last test below until it is mapped
 * here, or listed in EXEMPT_DIRECTIVES with the reason it is not compared.
 * @type {Object<string, string[]>}
 */
const DIRECTIVE_CHECKS = {
  'bindDirectives.js': [
    'bind',
    'bind-with-listener',
    'bind-with-listener-on-string-path',
    'editable',
    'editable-on-string-path',
    'interpolated-editable-on-string-path',
    'textarea-on-string-path',
  ],
  'componentTags.js': [
    'nesting-and-props',
    'slots',
    'dynamic-component',
    'template-slot-on-string-path',
    'virtual-list',
  ],
  'deadlock.js': ['deadlock'],
  'defer.js': ['defer-idle', 'defer-timer', 'defer-interaction', 'defer-expression', 'defer-visible'],
  'errorBoundary.js': ['error-boundary'],
  'eventDelegation.js': [
    'prop-binding',
    'prop-binding-on-string-path',
    'event-outside',
    'event-outside-on-string-path',
    'event-timing',
    'event-timing-on-string-path',
  ],
  'forLoops.js': ['for-array', 'for-object', 'for-map', 'for-set', 'for-range'],
  'portal.js': ['portal', 'portal-on-string-path'],
  'scopedSlots.js': ['scoped-slot'],
  'slotProps.js': ['scoped-slot'],
  'suspense.js': ['suspense'],
  'switchBlocks.js': ['switch', 'switch-on-string-path'],
  'transitions.js': ['transition', 'transition-on-show'],
  '@if': ['if-chain'],
  '@switch': ['switch', 'switch-on-string-path'],
  '@for': ['for-array', 'for-object', 'for-map', 'for-set', 'for-range'],
  '@defer': ['defer-idle', 'defer-timer', 'defer-interaction', 'defer-expression', 'defer-visible'],
  '@suspense': ['suspense'],
  '@errorBoundary': ['error-boundary'],
  '@deadlock': ['deadlock'],
  '@static': ['contracts'],
  '@isolated': ['contracts'],
  '@pure': ['contracts'],
  '@deterministic': ['contracts'],
  '@portal': ['portal', 'portal-on-string-path'],
  'data-ax-show': ['show', 'transition-on-show'],
  'data-ax-class': ['class'],
  'data-ax-style': ['style', 'style-on-string-path'],
  'data-ax-html': ['html'],
  'data-ax-bind': [
    'bind',
    'bind-with-listener',
    'bind-with-listener-on-string-path',
    'editable',
    'editable-on-string-path',
    'interpolated-editable-on-string-path',
    'textarea-on-string-path',
  ],
  'data-ax-validate': ['validate'],
  'data-ax-ref': ['ref'],
};

/**
 * Names from the same two lists that are deliberately not compared here, each
 * with the reason.
 * @type {Object<string, string>}
 */
const EXEMPT_DIRECTIVES = {
  'index.js': 'the pass pipeline: it orders the other modules and adds no construct of its own',
  'data-ax-key': 'an internal marker (AVX_W77): a template writes `key` on <@for>, as the for-* checks do',
};

test.describe('parity fixture coverage', () => {
  test('only the development bundle includes the deadlock source location', () => {
    // The compiled render program can omit the marker from the live DOM
    // even when it is present in the development template.
    const bundle = (dir) => fs.readFileSync(path.join(APPS_DIR, 'parity', dir, 'bundle.js'), 'utf8');
    expect(bundle('dist-dev')).toContain('data-ax-deadlock-loc=');
    expect(bundle('dist')).not.toContain('data-ax-deadlock-loc');
  });

  test('every data-construct section in the fixture has a check here, and every check a section', () => {
    // Read from the fixture sources rather than the browser, so a section on a
    // page no check visits is still counted.
    const srcDir = path.join(APPS_DIR, 'parity', 'src');
    const found = new Set();
    const scan = (dir) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) scan(full);
        else if (entry.name.endsWith('.js')) {
          for (const match of fs.readFileSync(full, 'utf8').matchAll(/data-construct="([^"]+)"/g)) {
            found.add(match[1]);
          }
        }
      }
    };
    scan(srcDir);

    expect([...found].sort()).toEqual(Object.keys(CONSTRUCTS).sort());
  });

  test('every directive module, block and directive has a check here, or is exempt with a reason', () => {
    const modules = fs
      .readdirSync(path.join(REPO_ROOT, 'lib', 'compiler', 'parser', 'directives'))
      .filter((file) => file.endsWith('.js'));
    // An arm such as <@else> belongs to its block and is not listed on its own.
    const arms = new Set(CONTROL_FLOW.flatMap((block) => block.children ?? []));
    const blocks = CONTROL_FLOW.filter((block) => !arms.has(block.name));
    const names = [...modules, ...[...blocks, ...DIRECTIVES].map((entry) => entry.name)];

    // Both ways: a name missing here fails, and so does one that is gone from
    // the framework. A name that is mapped and exempt appears twice and fails.
    expect([...Object.keys(DIRECTIVE_CHECKS), ...Object.keys(EXEMPT_DIRECTIVES)].sort()).toEqual(names.sort());
    for (const [name, checks] of Object.entries(DIRECTIVE_CHECKS)) {
      expect(checks.length, `${name} is mapped to no check`).toBeGreaterThan(0);
      for (const check of checks) {
        expect(Object.keys(CONSTRUCTS), `${name} is mapped to "${check}", which is not a check here`).toContain(check);
      }
    }
    for (const [name, reason] of Object.entries(EXEMPT_DIRECTIVES)) {
      expect(reason.trim(), `${name} is exempt without a reason`).not.toBe('');
    }
  });
});
