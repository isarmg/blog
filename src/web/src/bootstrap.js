import { startApplication } from '../runtime/startup.js';
import '../runtime/startup.css';

const pageModules = {
  admin: () => import('./admin/AdminApp.tsx'),
  public: () => import('./public/PublicApp.tsx'),
};

void startApplication(async () => {
  const area = window.location.pathname.startsWith('/admin') ? 'admin' : 'public';
  const [{ mountApplication }, { default: Page }] = await Promise.all([
    import('./main.tsx'),
    pageModules[area](),
  ]);
  if (document.documentElement.dataset.blogStartup === 'pending') {
    mountApplication(Page);
  }
});
