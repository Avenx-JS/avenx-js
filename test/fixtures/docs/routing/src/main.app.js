import { AvenxApp } from 'avenx-core/runtime';

// The route table of getting-started/routing-tutorial.md, so its pages build
// with the route parameters they are documented to receive.
const app = new AvenxApp({ target: '#app' });
app.initRouter({
  '/': { page: 'Home', title: 'Home' },
  '/login': { page: 'Login', title: 'Sign In' },
  '/profile/:id': { page: 'Profile', title: (params) => `User Profile #${params.id}` },
  '*': { page: 'NotFound', title: 'Page Not Found' },
});
