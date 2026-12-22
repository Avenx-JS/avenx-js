/**
 * @file routeRanking.test.js
 * @description Routes are ranked by specificity, not by declaration order (#2559).
 *
 * The matcher used to return the first declared pattern that matched, so
 * `/users/:id` declared before `/users/new` captured `#/users/new` as
 * `{ id: 'new' }` and the static route could never be reached. A `*` among a
 * parent's children was skipped at every level, so an unmatched child path
 * fell through to the root `*`.
 *
 * Every matching pattern is now ranked segment by segment -- static above
 * `:param` above `*` -- and ties keep declaration order.
 */

import assert from 'assert';
import { RouteMatcher } from '../../lib/core/runtime/RouteMatcher.js';
import { AvenxApp } from '../../lib/core/runtime/AvenxApp.js';
import { AvenxPage } from '../../lib/core/runtime/AvenxPage.js';
import { setupDOMMock, teardownDOMMock } from '../helpers/dom-mock.js';

console.log('Testing route ranking...');

/**
 * Resolves a hash against a route table.
 * @param {object} routes - The route table.
 * @param {string} hash - The URL hash.
 * @param {object} [options] - Router options.
 * @returns {{ definition: *, params: object, parent: (object|undefined), pattern: (string|undefined) }} The match.
 */
function resolve(routes, hash, options = {}) {
  const result = RouteMatcher.matchRoute(routes, hash, options);
  const params = { ...result.params };
  delete params.query;
  return {
    definition: result.matchedRoute ? result.matchedRoute.definition : null,
    pattern: result.matchedRoute ? result.matchedRoute.pattern : undefined,
    parent: result.matchedRoute ? result.matchedRoute.parent : undefined,
    params,
  };
}

/**
 * Builds a route table from entries, in the given order.
 * @param {Array<[string, *]>} entries - Pattern and definition pairs.
 * @returns {object} The route table.
 */
function table(entries) {
  return Object.fromEntries(entries);
}

/**
 * Both declaration orders of two routes, plus any trailing routes.
 * @param {[string, *]} a - The first route.
 * @param {[string, *]} b - The second route.
 * @param {Array<[string, *]>} [rest] - Routes declared after both.
 * @returns {object[]} The two tables.
 */
function bothOrders(a, b, rest = []) {
  return [table([a, b, ...rest]), table([b, a, ...rest])];
}

// --- static beats :param, whichever is declared first ---------------------
{
  for (const routes of bothOrders(['/users/:id', 'UserDetail'], ['/users/new', 'NewUser'], [['*', 'NotFound']])) {
    const order = Object.keys(routes).join(', ');
    assert.strictEqual(resolve(routes, '#/users/new').definition, 'NewUser', `#/users/new with ${order}`);
    assert.deepStrictEqual(resolve(routes, '#/users/new').params, {}, `#/users/new captures nothing (${order})`);

    const detail = resolve(routes, '#/users/42');
    assert.strictEqual(detail.definition, 'UserDetail', `#/users/42 with ${order}`);
    assert.deepStrictEqual(detail.params, { id: '42' }, `#/users/42 params with ${order}`);

    assert.strictEqual(resolve(routes, '#/nope').definition, 'NotFound', `root fallback with ${order}`);
  }
}

// --- :param beats *, whichever is declared first ---------------------------
{
  for (const routes of bothOrders(['/docs/*', 'DocsTree'], ['/docs/:slug', 'DocPage'])) {
    const order = Object.keys(routes).join(', ');
    const page = resolve(routes, '#/docs/intro');
    assert.strictEqual(page.definition, 'DocPage', `#/docs/intro with ${order}`);
    assert.deepStrictEqual(page.params, { slug: 'intro' });

    const tree = resolve(routes, '#/docs/guide/intro');
    assert.strictEqual(tree.definition, 'DocsTree', `#/docs/guide/intro with ${order}`);
    assert.deepStrictEqual(tree.params, { wildcard: 'guide/intro' });
  }

  // A catch-all `/*` declared first no longer swallows the routes after it.
  for (const routes of bothOrders(['/*', 'CatchAll'], ['/about', 'About'])) {
    const order = Object.keys(routes).join(', ');
    assert.strictEqual(resolve(routes, '#/about').definition, 'About', `#/about with ${order}`);
    assert.strictEqual(resolve(routes, '#/other').definition, 'CatchAll', `#/other with ${order}`);
  }

  // `/docs/*` also matches `#/docs` (with an empty wildcard), but the exact
  // `/docs` route is more specific.
  for (const routes of bothOrders(['/docs/*', 'DocsTree'], ['/docs', 'DocsIndex'])) {
    const order = Object.keys(routes).join(', ');
    assert.strictEqual(resolve(routes, '#/docs').definition, 'DocsIndex', `#/docs with ${order}`);
    assert.strictEqual(resolve(routes, '#/docs/a').definition, 'DocsTree', `#/docs/a with ${order}`);
  }
}

// --- ranks compare segment by segment, from the left ------------------------
{
  // `/users/:id` has a static first segment, `/:section/edit` a param one, so
  // the first wins even though the second has more static segments overall.
  for (const routes of bothOrders(['/:section/edit', 'SectionEdit'], ['/users/:id', 'UserDetail'])) {
    const order = Object.keys(routes).join(', ');
    const match = resolve(routes, '#/users/edit');
    assert.strictEqual(match.definition, 'UserDetail', `#/users/edit with ${order}`);
    assert.deepStrictEqual(match.params, { id: 'edit' });
    assert.strictEqual(resolve(routes, '#/posts/edit').definition, 'SectionEdit', `#/posts/edit with ${order}`);
  }

  for (const routes of bothOrders(['/:a/:b/*', 'Deep'], ['/:a/settings/*', 'Settings'])) {
    const order = Object.keys(routes).join(', ');
    assert.strictEqual(resolve(routes, '#/x/settings/y').definition, 'Settings', `with ${order}`);
    assert.strictEqual(resolve(routes, '#/x/other/y').definition, 'Deep', `with ${order}`);
  }
}

// --- equally specific patterns keep declaration order ---------------------
{
  const first = table([
    ['/users/:id', 'ById'],
    ['/users/:name', 'ByName'],
  ]);
  assert.strictEqual(resolve(first, '#/users/ada').definition, 'ById');
  assert.deepStrictEqual(resolve(first, '#/users/ada').params, { id: 'ada' });

  const swapped = table([
    ['/users/:name', 'ByName'],
    ['/users/:id', 'ById'],
  ]);
  assert.strictEqual(resolve(swapped, '#/users/ada').definition, 'ByName');
  assert.deepStrictEqual(resolve(swapped, '#/users/ada').params, { name: 'ada' });

  // Two spellings of the same pattern: the first declared wins.
  assert.strictEqual(
    resolve(
      table([
        ['', 'Home'],
        ['#/', 'Root'],
      ]),
      '#/',
    ).definition,
    'Home',
  );
  assert.strictEqual(
    resolve(
      table([
        ['#/', 'Root'],
        ['', 'Home'],
      ]),
      '#/',
    ).definition,
    'Root',
  );
}

// --- nested routes use the same ranking -------------------------------------
{
  const children = bothOrders([':id', 'UserDetail'], ['new', 'NewUser']);
  for (const kids of children) {
    const order = Object.keys(kids).join(', ');
    const parentDef = { layout: 'UsersLayout', children: kids };
    const routes = { '/users': parentDef, '*': 'NotFound' };

    const created = resolve(routes, '#/users/new');
    assert.strictEqual(created.definition, 'NewUser', `nested #/users/new with ${order}`);
    assert.strictEqual(created.parent.definition, parentDef, 'the parent is still reported');

    const detail = resolve(routes, '#/users/42');
    assert.strictEqual(detail.definition, 'UserDetail', `nested #/users/42 with ${order}`);
    assert.deepStrictEqual(detail.params, { id: '42' });
    assert.strictEqual(detail.parent.definition, parentDef);
  }

  // Array children rank the same way.
  const arrayParent = {
    layout: 'UsersLayout',
    children: [
      { path: ':id', page: 'UserDetail' },
      { path: 'new', page: 'NewUser' },
    ],
  };
  assert.strictEqual(resolve({ '/users': arrayParent }, '#/users/new').definition.page, 'NewUser');

  // Nested and top-level routes are ranked together: a static child beats a
  // top-level param route declared before its parent.
  const mixed = {
    '/users/:id': 'TopLevelDetail',
    '/users': { layout: 'UsersLayout', children: { new: 'NewUser' } },
  };
  assert.strictEqual(resolve(mixed, '#/users/new').definition, 'NewUser');
  assert.strictEqual(resolve(mixed, '#/users/42').definition, 'TopLevelDetail');

  // A parent that is itself a page still matches its own path.
  const withPage = { '/users': { page: 'UserList', children: { ':id': 'UserDetail' } } };
  assert.strictEqual(resolve(withPage, '#/users').definition.page, 'UserList');
  assert.strictEqual(resolve(withPage, '#/users').parent, undefined);

  // Grandchildren rank too.
  const deep = {
    '/org': {
      layout: 'OrgLayout',
      children: {
        ':team': { layout: 'TeamLayout', children: { ':member': 'Member', invite: 'Invite' } },
      },
    },
  };
  assert.strictEqual(resolve(deep, '#/org/core/invite').definition, 'Invite');
  assert.deepStrictEqual(resolve(deep, '#/org/core/invite').params, { team: 'core' });
  assert.strictEqual(resolve(deep, '#/org/core/ada').definition, 'Member');
}

// --- a `*` in children is that parent's fallback ----------------------------
{
  const parentDef = { layout: 'UsersLayout', children: { ':id': 'UserDetail', '*': 'UserNotFound' } };
  const routes = { '/': 'Home', '/users': parentDef, '*': 'NotFound' };

  const missing = resolve(routes, '#/users/42/extra');
  assert.strictEqual(missing.definition, 'UserNotFound', 'an unmatched child path uses the parent fallback');
  assert.strictEqual(missing.parent.definition, parentDef, 'the parent fallback mounts inside its layout');
  assert.deepStrictEqual(missing.params, { wildcard: '42/extra' });
  assert.strictEqual(missing.pattern, '#/users/*');

  assert.strictEqual(resolve(routes, '#/users/42').definition, 'UserDetail', 'a matching child still wins');
  assert.strictEqual(resolve(routes, '#/elsewhere').definition, 'NotFound', 'other paths use the root fallback');
  assert.strictEqual(resolve(routes, '#/').definition, 'Home');

  // Declared first, the child `*` still ranks below the param route.
  const fallbackFirst = { '/users': { layout: 'L', children: { '*': 'UserNotFound', ':id': 'UserDetail' } } };
  assert.strictEqual(resolve(fallbackFirst, '#/users/42').definition, 'UserDetail');

  // Array children with `path: '*'`.
  const arrayFallback = { '/users': { layout: 'L', children: [{ path: '*', page: 'UserNotFound' }] } };
  assert.strictEqual(resolve(arrayFallback, '#/users/x/y').definition.page, 'UserNotFound');

  // The deepest parent's fallback wins.
  const nested = {
    '/admin': {
      layout: 'Admin',
      children: { '*': 'AdminNotFound', users: { layout: 'Users', children: { '*': 'UsersNotFound' } } },
    },
  };
  assert.strictEqual(resolve(nested, '#/admin/users/x').definition, 'UsersNotFound');
  assert.strictEqual(resolve(nested, '#/admin/other').definition, 'AdminNotFound');

  // The child `*` is a route under its parent, so the router claims the hash.
  assert.strictEqual(RouteMatcher.matches(routes, '#/users/42/extra'), true);
  assert.strictEqual(RouteMatcher.matches(routes, '#/elsewhere'), false, 'the root `*` still does not count');
}

// --- a prefixed router ranks after stripping its prefix ---------------------
{
  for (const routes of bothOrders(['/:id', 'Item'], ['/new', 'NewItem'])) {
    const order = Object.keys(routes).join(', ');
    assert.strictEqual(resolve(routes, '#/shop/new', { prefix: '/shop' }).definition, 'NewItem', `with ${order}`);
    assert.deepStrictEqual(resolve(routes, '#/shop/7', { prefix: '/shop' }).params, { id: '7' });
  }
}

// --- the router mounts the static page whichever route is declared first ---
{
  /** The user detail page. */
  class UserDetail extends AvenxPage {
    /** @returns {string} Markup. */
    render() {
      return '<div>User detail</div>';
    }
  }
  /** The new-user page. */
  class NewUser extends AvenxPage {
    /** @returns {string} Markup. */
    render() {
      return '<div>New user</div>';
    }
  }

  const tick = () => new Promise((r) => setTimeout(r, 0));
  let listeners = [];
  global.window = {
    addEventListener: (event, cb) => {
      if (event === 'hashchange') listeners.push(cb);
    },
    removeEventListener: (event, cb) => {
      if (event === 'hashchange') listeners = listeners.filter((l) => l !== cb);
    },
    location: {
      _hash: '#/users/42',
      get hash() {
        return this._hash;
      },
      set hash(value) {
        this._hash = value;
        listeners.forEach((listener) => listener());
      },
    },
  };
  setupDOMMock();

  try {
    const app = new AvenxApp({ target: 'div' });
    app.registerPage('UserDetail', UserDetail);
    app.registerPage('NewUser', NewUser);
    const router = app.initRouter({ '/users/:id': 'UserDetail', '/users/new': 'NewUser' });
    await tick();

    window.location.hash = '#/users/new';
    await tick();
    assert.strictEqual(router.currentRoute.page, 'NewUser', '#/users/new mounts NewUser');

    window.location.hash = '#/users/42';
    await tick();
    assert.strictEqual(router.currentRoute.page, 'UserDetail', '#/users/42 mounts UserDetail');
    assert.strictEqual(router.currentRoute.params.id, '42');

    router.destroy();
  } finally {
    teardownDOMMock();
    delete global.window;
  }
}

console.log('  Route ranking tests passed!');
