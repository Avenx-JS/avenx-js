import session from '../../bridges/session.bridge.js';

<action name="signIn"> session.signIn(); </action>

<action name="signOut"> session.signOut(); </action>

<nav data-testid="nav">
  <@if $router.isNavigating>
    <p role="status" data-testid="nav-progress">Loading {{ $router.pendingRoute.page }}</p>
  </@if>
  <a href="#/" data-testid="nav-home">Home</a>
  <a href="#/profile/42" data-testid="nav-profile-42">Profile 42</a>
  <a href="#/profile/99" data-testid="nav-profile-99">Profile 99</a>
  <a href="#/dashboard?tab=analytics&amp;page=2" data-testid="nav-dashboard">Dashboard</a>
  <a href="#/admin" data-testid="nav-admin">Admin</a>
  <a href="#/admin?token=valid" data-testid="nav-admin-with-token">Admin (with token)</a>
  <a href="#/admin-layout/dashboard" data-testid="nav-layout-dashboard">Layout dashboard</a>
  <a href="#/slow" data-testid="nav-slow">Slow</a>
  <a href="#/slow?deny=1" data-testid="nav-slow-denied">Slow (denied)</a>
  <a href="#/admin-layout/users" data-testid="nav-layout-users">Layout users</a>
  <a href="#/profile/7" data-ax-link="/profile/7" data-testid="nav-ax-link-profile-7">Profile 7 (data-ax-link)</a>

  <span data-testid="session-status">{{ session.signedIn }}</span>
  <button data-testid="sign-in" @click="signIn()">Sign in</button>
  <button data-testid="sign-out" @click="signOut()">Sign out</button>
</nav>
