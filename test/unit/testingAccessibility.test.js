import assert from 'node:assert/strict';
import '../helpers/register-happy-dom.js';
import { AvenxComponent } from '../../lib/core/runtime/AvenxComponent.js';
import {
  AccessibilityAssertionError,
  expectNoViolations,
  getAccessibleName,
  getAccessibleRole,
  mountTestComponent,
} from '../../lib/core/testing.js';

const root = document.createElement('main');
root.innerHTML = `
  <h2 id="dialog-title">Delete account</h2>
  <div id="named-dialog" role="dialog" aria-labelledby="dialog-title"></div>
  <label for="email">Email address</label>
  <input id="email" type="email">
  <button id="save">Save changes</button>
  <input id="search" type="search" aria-label="Search settings">
`;

const dialog = root.querySelector('#named-dialog');
const email = root.querySelector('#email');
const button = root.querySelector('#save');
const search = root.querySelector('#search');
const genericLabel = document.createElement('div');
genericLabel.id = 'generic-dialog-title';
genericLabel.textContent = 'Privacy settings';
const genericDialog = document.createElement('div');
genericDialog.setAttribute('role', 'dialog');
genericDialog.setAttribute('aria-labelledby', genericLabel.id);
root.append(genericLabel, genericDialog);

assert.equal(getAccessibleName(dialog), 'Delete account', 'aria-labelledby supplies a dialog name');
assert.equal(getAccessibleName(genericDialog), 'Privacy settings', 'aria-labelledby reads text from a generic element');
assert.equal(getAccessibleName(email), 'Email address', 'a native label supplies a form control name');
assert.equal(getAccessibleRole(dialog), 'dialog', 'an explicit role is returned');
assert.equal(getAccessibleRole(button), 'button', 'the implicit button role is returned');
assert.equal(getAccessibleRole(search), 'searchbox', 'input type determines its implicit role');
assert.equal(getAccessibleName(search), 'Search settings', 'aria-label supplies a name');

const hiddenVisibilityParent = document.createElement('div');
hiddenVisibilityParent.setAttribute('style', 'visibility: hidden');
const visibleDescendant = document.createElement('button');
visibleDescendant.setAttribute('style', 'visibility: visible');
visibleDescendant.textContent = 'Visible child';
hiddenVisibilityParent.append(visibleDescendant);
assert.equal(
  getAccessibleName(visibleDescendant),
  'Visible child',
  'a visible descendant can override an inherited hidden visibility value',
);

const skippedContent = document.createElement('button');
skippedContent.setAttribute('style', 'content-visibility: hidden');
skippedContent.textContent = 'Skipped content';
assert.equal(getAccessibleName(skippedContent), '', 'content-visibility:hidden excludes an unreferenced name');

const clean = expectNoViolations(root);
assert.equal(clean.passed, true);
assert.deepEqual(clean.violations, []);
assert.ok(clean.skippedRules.some((rule) => rule.includes('Layout-dependent')));

const unnamedDialog = document.createElement('div');
unnamedDialog.setAttribute('role', 'dialog');
unnamedDialog.textContent = 'This text is not the dialog name';
assert.equal(getAccessibleName(unnamedDialog), '', 'dialog contents are not treated as its name');
assert.throws(
  () => expectNoViolations(unnamedDialog),
  (error) => {
    assert.ok(error instanceof AccessibilityAssertionError);
    assert.ok(error.violations.some((item) => item.code === 'AVX_W103'));
    assert.match(error.message, /dialog.*no accessible name/i);
    return true;
  },
);

const invalidRoleProperty = document.createElement('div');
invalidRoleProperty.setAttribute('role', 'dialog');
invalidRoleProperty.setAttribute('aria-label', 'Save settings');
invalidRoleProperty.setAttribute('aria-checked', 'true');
assert.throws(
  () => expectNoViolations(invalidRoleProperty),
  (error) => error.violations.some((item) => item.code === 'AVX_W102'),
);

const labelled = document.createElement('button');
labelled.setAttribute('aria-labelledby', 'missing-label');
const brokenRoot = document.createElement('div');
brokenRoot.append(labelled);
assert.throws(
  () => expectNoViolations(brokenRoot),
  (error) =>
    error.violations.some((item) => item.code === 'AVX_W89') &&
    error.violations.some((item) => item.code === 'AVX_W69'),
);

class RepeatedRows extends AvenxComponent {
  constructor(bridges, props) {
    const rows = props.items.map((item) => `<li id="loop-row">${item}</li>`).join('');
    super({}, {}, bridges, `<ul>${rows}</ul>`, {}, props);
  }
}

const wrapper = await mountTestComponent(RepeatedRows, { props: { items: ['first', 'second'] } });
assert.equal(wrapper.container.querySelectorAll('[id="loop-row"]').length, 2, 'the loop renders duplicate ids');
assert.throws(
  () => expectNoViolations(wrapper),
  (error) =>
    error.violations.some((item) => item.code === 'AVX_W30') &&
    error.violations.some((item) => item.message.includes('loop-row')),
);
wrapper.unmount();

console.log('Rendered accessibility testing helpers passed.');
