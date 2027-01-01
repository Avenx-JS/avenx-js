import assert from 'node:assert/strict';
import '../helpers/register-happy-dom.js';
import '../../lib/core/renderer/installStringRenderer.js';
import { AvenxApp } from '../../lib/core/runtime/AvenxApp.js';
import { AvenxPage } from '../../lib/core/runtime/AvenxPage.js';

class AdminLayout extends AvenxPage {
  static instance = null;

  constructor(...args) {
    super(...args);
    AdminLayout.instance = this;
  }

  render() {
    return '<div data-layout><slot></slot></div>';
  }
}

class Page extends AvenxPage {
  render() { return '<section data-page>Page</section>'; }
}

const tick = async () => {
  await new Promise((resolve) => setTimeout(resolve, 0));
  await new Promise((resolve) => setTimeout(resolve, 0));
};

async function testNestedRouteLayout() {
  const container = document.createElement('div');
  container.id = 'app';
  document.body.appendChild(container);
  window.location.hash = '#/admin/dashboard';
  AdminLayout.instance = null;

  const app = new AvenxApp({ target: '#app' });
  app.registerPage('Dashboard', Page);
  app.registerPage('Users', Page);
  app.registerPage('Home', Page);
  const router = app.initRouter({
    '/admin': {
      layout: AdminLayout,
      children: [
        { path: '/dashboard', page: 'Dashboard' },
        { path: '/users', page: 'Users' },
      ],
    },
    '/': 'Home',
  });

  try {
    await tick();
    const layout = app.target.querySelector('[data-layout]');
    assert.ok(layout, 'the configured parent layout should be rendered');
    assert.ok(app.target.querySelector('[data-page]'), 'the active child should render inside the layout');
    AdminLayout.instance.state.activeTab = 'users';

    router.navigate('#/admin/users');
    await tick();
    assert.equal(app.target.querySelector('[data-layout]'), layout);
    assert.equal(AdminLayout.instance.state.activeTab, 'users');
    assert.ok(app.target.querySelector('[data-page]'));

    router.navigate('#/');
    await tick();
    assert.equal(app.target.querySelector('[data-layout]'), null);
    assert.throws(() => app.mountPage('Dashboard', {}, { layout: 'MissingLayout' }), /AVX_R02.*MissingLayout/);
  } finally {
    router.destroy();
    container.remove();
  }
}

testNestedRouteLayout()
  .then(testMultiLevelNestedRoutes)
  .then(testDeepGuardsMetadataKeepAliveAndRemount)
  .then(testCachedLeafUnderTwoLayoutsAndSameLeafDistinctChains)
  .then(() => console.log('Nested route layout tests passed'))
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });

/**
 * Helper to create a clean memory-routed app on a fresh `#app` container.
 * @param {object} [appOptions] - Options passed to `AvenxApp`.
 * @returns {{ app: AvenxApp, container: Element, cleanup: function(object): void }}
 */
function createApp(appOptions = {}) {
  const container = document.createElement('div');
  container.id = 'app';
  document.body.appendChild(container);
  const app = new AvenxApp({ target: '#app', ...appOptions });
  return {
    app,
    container,
    cleanup(router) {
      router?.destroy();
      app.unmount();
      container.remove();
    },
  };
}

/**
 * Tests 3-level and 4-level sibling navigation, relative paths, per-layout
 * outlets, layout state and scroll preservation.
 */
async function testMultiLevelNestedRoutes() {
  const lifecycle = [];
  const makeLayout = (label) =>
    class extends AvenxPage {
      render() {
        return `<div data-layout="${label}"><slot></slot></div>`;
      }
      onMount() {
        lifecycle.push(`${label}:mount`);
      }
      onUnmount() {
        lifecycle.push(`${label}:unmount`);
      }
    };
  const makeLeaf = (label) =>
    class extends AvenxPage {
      render() {
        return `<section data-page="${label}">${label}</section>`;
      }
      onMount() {
        lifecycle.push(`${label}:mount`);
      }
      onUnmount() {
        lifecycle.push(`${label}:unmount`);
      }
    };

  const SettingsLayout = makeLayout('settings');
  const BillingLayout = makeLayout('billing');
  const SubLayout = makeLayout('sub');
  const { app, container, cleanup } = createApp();
  app.registerPage('Invoices', makeLeaf('invoices'));
  app.registerPage('Methods', makeLeaf('methods'));
  app.registerPage('History', makeLeaf('history'));
  app.registerPage('Profile', makeLeaf('profile'));
  app.registerPage('Home', makeLeaf('home'));

  const router = app.initRouter(
    {
      '/settings': {
        layout: SettingsLayout,
        children: [
          { path: 'profile', page: 'Profile' },
          {
            path: 'billing',
            layout: BillingLayout,
            children: [
              { path: 'invoices', page: 'Invoices' },
              { path: 'methods', page: 'Methods' },
              {
                path: 'archive',
                layout: SubLayout,
                children: [{ path: 'history', page: 'History' }],
              },
            ],
          },
        ],
      },
      '/': 'Home',
    },
    { mode: 'memory', initialHash: '#/settings/billing/invoices' },
  );

  try {
    await tick();
    const settingsEl = container.querySelector('[data-layout="settings"]');
    const billingEl = container.querySelector('[data-layout="billing"]');
    assert.ok(settingsEl, 'settings layout rendered');
    assert.ok(billingEl, 'billing layout rendered inside settings');
    assert.ok(billingEl.querySelector('[data-page="invoices"]'), 'invoices rendered inside billing outlet');
    assert.equal(app.activeComponents.length, 3);
    const [settingsInst, billingInst] = app.activeComponents;
    settingsInst.state.tab = 'billing';
    billingInst.state.filter = 'unpaid';
    billingEl.scrollTop = 120;

    // Sibling switch at depth 3 preserves both layouts (instances, state, DOM, scrollTop).
    lifecycle.length = 0;
    router.navigate('#/settings/billing/methods');
    await tick();
    assert.deepEqual(lifecycle, ['invoices:unmount', 'methods:mount']);
    assert.equal(app.activeComponents[0], settingsInst);
    assert.equal(app.activeComponents[1], billingInst);
    assert.equal(container.querySelector('[data-layout="settings"]'), settingsEl);
    assert.equal(container.querySelector('[data-layout="billing"]'), billingEl);
    assert.equal(settingsInst.state.tab, 'billing');
    assert.equal(billingInst.state.filter, 'unpaid');
    assert.equal(billingEl.scrollTop, 120);
    assert.ok(billingEl.querySelector('[data-page="methods"]'));

    // Deeper 4th-level route keeps both ancestor layouts mounted.
    lifecycle.length = 0;
    router.navigate('#/settings/billing/archive/history');
    await tick();
    assert.deepEqual(lifecycle, ['methods:unmount', 'sub:mount', 'history:mount']);
    assert.equal(app.activeComponents.length, 4);
    assert.ok(container.querySelector('[data-layout="settings"] [data-layout="billing"] [data-layout="sub"] [data-page="history"]'));

    // Sibling switch at depth 2 keeps SettingsLayout mounted and tears down BillingLayout + SubLayout + leaf.
    lifecycle.length = 0;
    router.navigate('#/settings/profile');
    await tick();
    assert.deepEqual(lifecycle, ['history:unmount', 'sub:unmount', 'billing:unmount', 'profile:mount']);
    assert.equal(app.activeComponents.length, 2);
    assert.equal(app.activeComponents[0], settingsInst);
    assert.equal(container.querySelector('[data-layout="billing"]'), null);
    assert.ok(settingsEl.querySelector('[data-page="profile"]'));
  } finally {
    cleanup(router);
  }
}

/**
 * Tests outermost-to-innermost guard order, rejection short-circuiting,
 * metadata merging, and per-level `remountOnParams`.
 */
async function testDeepGuardsMetadataKeepAliveAndRemount() {
  const guardOrder = [];
  const mountLog = [];
  let blockBilling = false;

  const makeLayout = (label) =>
    class extends AvenxPage {
      render() {
        return `<div data-layout="${label}"><slot></slot></div>`;
      }
      onMount() {
        mountLog.push(`${label}:mount:${this.params.orgId || ''}`);
      }
      onUnmount() {
        mountLog.push(`${label}:unmount:${this.params.orgId || ''}`);
      }
    };
  const makeLeaf = (label) =>
    class extends AvenxPage {
      render() {
        return `<section data-page="${label}">${this.params.memberId || ''}</section>`;
      }
      onMount() {
        mountLog.push(`${label}:mount:${this.params.memberId || ''}`);
      }
      onUnmount() {
        mountLog.push(`${label}:unmount:${this.params.memberId || ''}`);
      }
    };

  const { app, cleanup } = createApp();
  app.registerPage('Member', makeLeaf('member'));
  app.registerPage('Invite', makeLeaf('invite'));
  app.registerPage('Home', makeLeaf('home'));

  const router = app.initRouter(
    {
      '/': 'Home',
      '/org/:orgId': {
        layout: makeLayout('org'),
        remountOnParams: true,
        meta: { requiresAuth: true, scope: 'org', orgTag: 'root' },
        guards: [
          () => {
            guardOrder.push('org');
            return true;
          },
        ],
        children: [
          {
            path: 'teams/:teamId',
            layout: makeLayout('team'),
            meta: { scope: 'team', teamTag: 'mid' },
            guards: [
              () => {
                guardOrder.push('team');
                return !blockBilling;
              },
            ],
            children: [
              {
                path: 'invite',
                page: 'Invite',
                meta: { title: 'Invite' },
                guards: [
                  () => {
                    guardOrder.push('invite');
                    return true;
                  },
                ],
              },
              {
                path: ':memberId',
                page: 'Member',
                remountOnParams: true,
                meta: { title: 'Member' },
                guards: [
                  () => {
                    guardOrder.push('member');
                    return true;
                  },
                ],
              },
            ],
          },
        ],
      },
    },
    { mode: 'memory', initialHash: '#/' },
  );

  router.beforeEach(() => {
    guardOrder.push('global');
    return true;
  });

  try {
    await tick();

    // Guard order + merged meta + static child beats param sibling at depth 3.
    guardOrder.length = 0;
    router.navigate('#/org/acme/teams/core/invite');
    await tick();
    assert.deepEqual(guardOrder, ['global', 'org', 'team', 'invite']);
    assert.equal(router.currentRoute.page, 'Invite');
    assert.deepEqual({ ...router.currentRoute.meta }, {
      requiresAuth: true,
      scope: 'team',
      orgTag: 'root',
      teamTag: 'mid',
      title: 'Invite',
    });
    assert.deepEqual({ orgId: router.currentRoute.params.orgId, teamId: router.currentRoute.params.teamId }, {
      orgId: 'acme',
      teamId: 'core',
    });

    // Guard rejection at middle level stops leaf guard from running.
    guardOrder.length = 0;
    blockBilling = true;
    router.navigate('#/org/acme/teams/core/42');
    await tick();
    assert.deepEqual(guardOrder, ['global', 'org', 'team']);
    assert.equal(router.currentRoute.page, 'Invite');
    blockBilling = false;

    // Allow navigation to member 42, then change :memberId (leaf only rebuilds).
    router.navigate('#/org/acme/teams/core/42');
    await tick();
    const [orgInst, teamInst] = app.activeComponents;
    mountLog.length = 0;
    router.navigate('#/org/acme/teams/core/99');
    await tick();
    assert.deepEqual(mountLog, ['member:unmount:42', 'member:mount:99']);
    assert.equal(app.activeComponents[0], orgInst);
    assert.equal(app.activeComponents[1], teamInst);

    // Changing :teamId keeps both layouts mounted, updates TeamLayout params, and rebuilds Member (remountOnParams).
    mountLog.length = 0;
    router.navigate('#/org/acme/teams/ops/99');
    await tick();
    assert.deepEqual(mountLog, ['member:unmount:99', 'member:mount:99']);
    assert.equal(app.activeComponents[0], orgInst);
    assert.equal(app.activeComponents[1], teamInst);
    assert.equal(teamInst.params.teamId, 'ops');

    // Changing :orgId rebuilds OrgLayout (and its subtree).
    mountLog.length = 0;
    router.navigate('#/org/beta/teams/ops/99');
    await tick();
    assert.deepEqual(mountLog, [
      'member:unmount:99',
      'team:unmount:acme',
      'org:unmount:acme',
      'org:mount:beta',
      'team:mount:beta',
      'member:mount:99',
    ]);
    assert.notEqual(app.activeComponents[0], orgInst);
  } finally {
    cleanup(router);
  }
}

/**
 * Tests keep-alive caching, priority eviction, and restoration of a cached leaf
 * under two layouts, plus chain-scoped cache keys for the same leaf under two
 * different layout stacks.
 */
async function testCachedLeafUnderTwoLayoutsAndSameLeafDistinctChains() {
  const events = [];
  const makeLayout = (label) =>
    class extends AvenxPage {
      render() {
        return `<div data-layout="${label}"><slot></slot></div>`;
      }
    };
  const makeLeaf = (label) =>
    class extends AvenxPage {
      render() {
        return `<section data-page="${label}">${label}</section>`;
      }
      onMount() {
        events.push(`${label}:mount`);
      }
      onActivate() {
        events.push(`${label}:activate`);
      }
      onDeactivate() {
        events.push(`${label}:deactivate`);
      }
      onUnmount() {
        events.push(`${label}:unmount`);
      }
    };

  const SettingsLayout = makeLayout('settings');
  const AltLayout = makeLayout('alt');
  const BillingLayout = makeLayout('billing');

  const { app, container, cleanup } = createApp({ keepAliveLimit: 2 });
  const SharedLeaf = makeLeaf('shared');
  app.registerPage('Shared', SharedLeaf);
  app.registerPage('Methods', makeLeaf('methods'));
  app.registerPage('Security', makeLeaf('security'));
  app.registerPage('Home', makeLeaf('home'));

  const router = app.initRouter(
    {
      '/': 'Home',
      '/settings': {
        layout: SettingsLayout,
        children: [
          {
            path: 'billing',
            layout: BillingLayout,
            children: [
              { path: 'shared', page: 'Shared', keepAlive: { priority: 'high' } },
              { path: 'methods', page: 'Methods', keepAlive: true },
              { path: 'security', page: 'Security', keepAlive: true },
            ],
          },
        ],
      },
      '/alt': {
        layout: AltLayout,
        children: [
          {
            path: 'billing',
            layout: BillingLayout,
            children: [{ path: 'shared', page: 'Shared', keepAlive: true }],
          },
        ],
      },
    },
    { mode: 'memory', initialHash: '#/settings/billing/shared' },
  );

  try {
    await tick();
    const [settingsInst, billingInst, sharedSettingsInst] = app.activeComponents;
    sharedSettingsInst.state.draft = 'saved-under-settings';

    // Navigate across siblings under the same two layouts; high-priority Shared survives eviction of Methods.
    router.navigate('#/settings/billing/methods');
    await tick();
    router.navigate('#/settings/billing/security');
    await tick();
    events.length = 0;
    router.navigate('#/settings/billing/shared');
    await tick();
    assert.equal(app.activeComponents[0], settingsInst, 'outer layout preserved');
    assert.equal(app.activeComponents[1], billingInst, 'inner layout preserved');
    assert.equal(app.activeComponents[2], sharedSettingsInst, 'cached leaf restored under two layouts');
    assert.equal(sharedSettingsInst.state.draft, 'saved-under-settings');
    assert.ok(container.querySelector('[data-layout="settings"] [data-layout="billing"] [data-page="shared"]'));
    assert.ok(events.includes('shared:activate') && !events.includes('shared:mount'));

    // Leave the entire branch to /home and return: fresh layouts wrap the restored cached leaf.
    router.navigate('#/');
    await tick();
    events.length = 0;
    router.navigate('#/settings/billing/shared');
    await tick();
    assert.notEqual(app.activeComponents[0], settingsInst, 'outer layout remounted');
    assert.notEqual(app.activeComponents[1], billingInst, 'inner layout remounted');
    assert.equal(app.activeComponents[2], sharedSettingsInst, 'cached leaf restored after leaving branch');
    assert.equal(sharedSettingsInst.state.draft, 'saved-under-settings');
    assert.ok(container.querySelector('[data-layout="settings"] [data-layout="billing"] [data-page="shared"]'));

    // Same leaf under a different layout chain gets its own cache entry and instance.
    router.navigate('#/alt/billing/shared');
    await tick();
    const sharedAltInst = app.activeComponents[2];
    assert.notEqual(sharedAltInst, sharedSettingsInst, 'different layout chains must not share cached leaf');
    sharedAltInst.state.draft = 'saved-under-alt';

    router.navigate('#/settings/billing/shared');
    await tick();
    assert.equal(app.activeComponents[2], sharedSettingsInst, 'settings chain restores its own instance');
    assert.equal(sharedSettingsInst.state.draft, 'saved-under-settings');

    router.navigate('#/alt/billing/shared');
    await tick();
    assert.equal(app.activeComponents[2], sharedAltInst, 'alt chain restores its own instance');
    assert.equal(sharedAltInst.state.draft, 'saved-under-alt');
  } finally {
    cleanup(router);
  }
}
