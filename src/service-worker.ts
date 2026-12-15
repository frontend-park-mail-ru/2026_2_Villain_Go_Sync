import { IS_PRODUCTION } from './config';

export let workerReady: Promise<void> | undefined;

/** Даёт воркеру время перехватить первые публичные запросы, пока страница уже отображается. */
export function registerServiceWorker(): void {
  if (!IS_PRODUCTION || !('serviceWorker' in navigator)) { return; }
  const workers = navigator.serviceWorker;
  const registration = workers.register('/sw.js').catch(() => null);
  if (workers.controller) { return; }
  workerReady = new Promise<void>((resolve) => {
    const finish = (): void => {
      clearTimeout(timer);
      workers.removeEventListener('controllerchange', finish);
      workerReady = undefined;
      resolve();
    };
    const timer = window.setTimeout(finish, 3000);
    workers.addEventListener('controllerchange', finish);
    void registration.then((worker) => { if (!worker) { finish(); } });
  });
}
