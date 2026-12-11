import { AvenxApp } from 'avenx-core/runtime';
import Example from './pages/example.page.js';

const app = new AvenxApp({ target: '#app' });
app.registerPage('Example', Example);
app.mountPage('Example');
