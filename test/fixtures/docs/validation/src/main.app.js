import { AvenxApp } from 'avenx-core/runtime';

const app = new AvenxApp({ target: '#app' });
app.validationRule('unique', async () => true);
app.mountPage('Home');
