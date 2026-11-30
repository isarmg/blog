import { startApplication } from '../runtime/startup.js';
import '../runtime/startup.css';
import { loadPublicPage } from './public/routes.ts';

void startApplication(async () => {
  const { pathname } = window.location;
  const [{ mountApplication }, Page] = await Promise.all([
    import('./main.tsx'),
    pathname.startsWith('/admin')
      ? import('./admin/AdminApp.tsx').then(module => module.default)
      : loadPublicPage(pathname),
  ]);
  if (document.documentElement.dataset.blogStartup === 'pending') {
    mountApplication(Page);
  }
});
