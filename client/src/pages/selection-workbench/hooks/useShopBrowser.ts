import { useEffect, useSyncExternalStore } from 'react';

import { shopBrowserBridge } from '../collector/shop-browser-bridge';
import type { ShopBrowserSnapshot } from '../collector/shop-browser-types';

export function useShopBrowser(active: boolean): ShopBrowserSnapshot {
  const snapshot = useSyncExternalStore(
    shopBrowserBridge.subscribe,
    shopBrowserBridge.getSnapshot,
    shopBrowserBridge.getSnapshot,
  );

  useEffect(() => {
    const sync = () => shopBrowserBridge.setVisible(active && !document.hidden);
    sync();
    document.addEventListener('visibilitychange', sync);
    return () => {
      document.removeEventListener('visibilitychange', sync);
      shopBrowserBridge.setVisible(false);
    };
  }, [active]);

  return snapshot;
}
