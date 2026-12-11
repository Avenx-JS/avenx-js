import { AvenxApp } from 'avenx-core/runtime';
import ExampleComp from './components/example.component.js';
import ExamplePage from './pages/example.page.js';

const app = new AvenxApp({ target: '#app' });
app.register('Example', ExampleComp);
app.registerPage('Example', ExamplePage);
app.mountPage('Example');
