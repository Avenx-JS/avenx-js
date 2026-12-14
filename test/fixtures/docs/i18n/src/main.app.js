import { AvenxApp } from 'avenx-core/runtime';
import LanguageSwitcher from './components/language-switcher/language-switcher.component.js';

const app = new AvenxApp({ target: '#app' });
app.register('LanguageSwitcher', LanguageSwitcher);
app.mountPage('Storefront');
