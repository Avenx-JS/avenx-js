import { AvenxApp } from 'avenx-core/runtime';

const app = new AvenxApp({ target: '#app' });

app.initRouter({
  '': 'Forms',
  '#/checkable-validation': 'CheckableValidation',
  '#/block-validation': 'BlockValidation',
});
