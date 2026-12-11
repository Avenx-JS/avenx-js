import { AvenxApp } from 'avenx-core/runtime';
import Example from './components/example.component.js';

const app = new AvenxApp({ target: '#app' });
app.register('Example', Example);
app.mount('Example');
app.initRouter({ '/': 'Home' });
