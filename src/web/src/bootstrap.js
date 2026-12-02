import { startApplication } from '../runtime/startup.js';
import '../runtime/startup.css';
import { loadPublicPage } from './public/routes.ts';

void startApplication(async () => {
  const { pathname } = window.location;
  const [{ mountApplication }, Application] = await Promise.all([
    import('./main.tsx'),
    pathname === '/admin'
      ? import('./admin/AdminApp.tsx').then(module => module.default)
      : Promise.all([import('./public/PublicNavigation.tsx'), loadPublicPage(pathname)])
        .then(([{ createPublicApplication }, Page]) => createPublicApplication(Page)),
  ]);
  if (document.documentElement.dataset.blogStartup === 'pending') {
    mountApplication(Application);
  }
});
