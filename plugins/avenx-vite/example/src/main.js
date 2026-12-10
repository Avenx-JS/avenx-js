import { AvenxApp } from 'avenx-core/runtime';
import 'avenx-core/runtime/router';
import Hello from './components/Hello.component.js';
import Home from './pages/Home.page.js';

const app = new AvenxApp({ target: '#app' });

app.register('Hello', Hello);
app.registerPage('Home', Home);

app.initRouter({
  '/': 'Home',
});
