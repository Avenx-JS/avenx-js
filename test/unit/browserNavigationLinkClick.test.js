/**
 * @file browserNavigationLinkClick.test.js
 * @description Which clicks on a `data-ax-link` element the browser delegate
 * hands to the router, and which it leaves to the browser.
 *
 * Issue #2495: the delegate took every click inside a `data-ax-link` element
 * and cancelled the browser's own action, so Ctrl+click, Cmd+click and
 * Shift+click on a link navigated in the current tab, a link with
 * `target="_blank"` or `download` did too, and a click another handler had
 * already prevented still navigated.
 */
import assert from 'assert';
import '../helpers/register-happy-dom.js';
import { AvenxRouter } from '../../lib/core/runtime/AvenxRouter.js';
import { BrowserNavigationDelegate } from '../../lib/core/runtime/navigation/BrowserNavigationDelegate.js';

console.log('Testing which data-ax-link clicks the browser delegate leaves to the browser...');

const delegate = new BrowserNavigationDelegate();
const hashes = [];
// The router writes the hash through its delegate. Recording it here keeps the
// test page where it is, and shows the hash the router computed, prefix included.
delegate.setHash = (hash) => hashes.push(hash);
const router = new AvenxRouter({}, { '/': 'Home', '/login': 'Login' }, { prefix: '/widget', delegate });

// Registered after the delegate's own listener, so it runs second: it records
// whether the browser's action was cancelled by then, and then cancels it so the
// test environment never follows a link itself.
let prevented = null;
const settle = (event) => {
  prevented = event.defaultPrevented;
  event.preventDefault();
};
window.addEventListener('click', settle);

/**
 * Renders markup and returns the element marked `data-testid="hit"`.
 * @param {string} html - The markup.
 * @returns {Element} The element to click.
 */
function render(html) {
  document.body.innerHTML = html;
  return document.querySelector('[data-testid="hit"]');
}

/**
 * Dispatches a click the way the browser does for a user's click.
 * @param {Element} element - The element clicked.
 * @param {object} [init] - MouseEvent options, such as a modifier key or `button`.
 * @returns {{hashes: string[], prevented: boolean}} The hashes the router set, and whether the click's default was cancelled.
 */
function click(element, init = {}) {
  hashes.length = 0;
  prevented = null;
  element.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, ...init }));
  return { hashes: [...hashes], prevented };
}

const LINK = '<a href="#/widget/login" data-ax-link="/login" data-testid="hit">Login</a>';
const MODIFIERS = ['ctrlKey', 'metaKey', 'shiftKey', 'altKey'];

// --- A plain click is the router's -------------------------------------------
{
  const result = click(render(LINK));
  assert.deepStrictEqual(
    result.hashes,
    ['#/widget/login'],
    'a plain click navigates through the router, prefix applied',
  );
  assert.strictEqual(result.prevented, true, 'and the browser does not follow the href as well');
}

// --- A modified click on a link is the browser's -----------------------------
for (const key of MODIFIERS) {
  const result = click(render(LINK), { [key]: true });
  assert.deepStrictEqual(result.hashes, [], `a click with ${key} held does not navigate in this tab`);
  assert.strictEqual(result.prevented, false, `and is left to the browser (${key})`);
}

// --- A click inside the link counts as a click on it -------------------------
{
  const label = render('<a href="#/widget/login" data-ax-link="/login"><span data-testid="hit">Login</span></a>');
  assert.deepStrictEqual(click(label).hashes, ['#/widget/login'], 'a plain click on a child of the link navigates');
  assert.deepStrictEqual(click(label, { ctrlKey: true }).hashes, [], 'a Ctrl+click on it is left to the browser');
}

// --- target and download -----------------------------------------------------
{
  const blank = click(
    render('<a href="#/widget/login" target="_blank" data-ax-link="/login" data-testid="hit">Login</a>'),
  );
  assert.deepStrictEqual(blank.hashes, [], 'a link with target="_blank" does not navigate in this tab');
  assert.strictEqual(blank.prevented, false, 'and is left to the browser');

  const named = click(
    render('<a href="#/widget/login" target="help" data-ax-link="/login" data-testid="hit">Login</a>'),
  );
  assert.deepStrictEqual(named.hashes, [], 'nor does a link with a named target');

  const download = click(render('<a href="#/widget/login" download data-ax-link="/login" data-testid="hit">Login</a>'));
  assert.deepStrictEqual(download.hashes, [], 'nor does a link with download');
  assert.strictEqual(download.prevented, false, 'which the browser downloads');

  const self = click(
    render('<a href="#/widget/login" target="_self" data-ax-link="/login" data-testid="hit">Login</a>'),
  );
  assert.deepStrictEqual(self.hashes, ['#/widget/login'], 'target="_self" is still the router\'s');

  const upper = click(
    render('<a href="#/widget/login" target="_SELF" data-ax-link="/login" data-testid="hit">Login</a>'),
  );
  assert.deepStrictEqual(upper.hashes, ['#/widget/login'], 'in any letter case, as for the browser');
}

// --- A click another handler already prevented --------------------------------
{
  const like = render('<div data-ax-link="/login"><button type="button" data-testid="hit">Like</button></div>');
  like.addEventListener('click', (event) => event.preventDefault());
  assert.deepStrictEqual(click(like).hashes, [], 'a click whose default was already prevented does not navigate');
}

// --- No href, no browser default: modified clicks still navigate -------------
{
  const button = render('<button type="button" data-ax-link="/login" data-testid="hit">Login</button>');
  assert.deepStrictEqual(click(button).hashes, ['#/widget/login'], 'a plain click on a button navigates');
  for (const key of MODIFIERS) {
    assert.deepStrictEqual(
      click(button, { [key]: true }).hashes,
      ['#/widget/login'],
      `a button still navigates with ${key} held`,
    );
  }
  const placeholder = render('<a data-ax-link="/login" data-testid="hit">Login</a>');
  assert.deepStrictEqual(
    click(placeholder, { ctrlKey: true }).hashes,
    ['#/widget/login'],
    'and so does a link without an href',
  );
  const block = render('<div href="#/widget/login" data-ax-link="/login" data-testid="hit">Login</div>');
  assert.deepStrictEqual(
    click(block, { ctrlKey: true }).hashes,
    ['#/widget/login'],
    'and an element that is not a link, whatever its attributes',
  );
}

// --- Only the primary button navigates ---------------------------------------
{
  assert.deepStrictEqual(click(render(LINK), { button: 1 }).hashes, [], 'a middle-button click is left to the browser');
  const button = render('<button type="button" data-ax-link="/login" data-testid="hit">Login</button>');
  assert.deepStrictEqual(click(button, { button: 2 }).hashes, [], 'on a button too');

  // A plain Event has no button at all, and is still an ordinary click.
  hashes.length = 0;
  render(LINK).dispatchEvent(new Event('click', { bubbles: true, cancelable: true }));
  assert.deepStrictEqual(hashes, ['#/widget/login'], 'a click event that carries no button still navigates');
}

router.destroy();
window.removeEventListener('click', settle);
document.body.innerHTML = '';

console.log('  ✅ data-ax-link clicks passed!');
