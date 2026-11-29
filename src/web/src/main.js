import { startApplication } from '../runtime/startup.js';
import '../runtime/startup.css';

void startApplication(async () => {
  const { mountApplication } = await import('./main.tsx');
  if (document.documentElement.dataset.blogStartup === 'pending') {
    mountApplication();
  }
});
