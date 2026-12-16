const DB_NAME = 'aibac_page_cache';
const STORE_NAME = 'pages';

function openCacheDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function saveLocalPageDataUrl(key: string, dataUrl: string): Promise<void> {
  try {
    const idb = await openCacheDb();
    await new Promise<void>((resolve, reject) => {
      const tx = idb.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(dataUrl, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore IndexedDB quota errors gracefully
  }
}

export async function getLocalPageDataUrl(key: string): Promise<string | null> {
  try {
    const idb = await openCacheDb();
    return await new Promise<string | null>((resolve, reject) => {
      const tx = idb.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(key);
      req.onsuccess = () => resolve((req.result as string | undefined) ?? null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

export async function uploadPageImage(
  _uid: string,
  fileId: string,
  pageNumber: number,
  dataUrl: string,
): Promise<string> {
  const localKey = `local://${fileId}/${pageNumber}`;
  await saveLocalPageDataUrl(localKey, dataUrl);
  return localKey;
}

export async function resolvePageImageSrc(urlOrLocalKey: string): Promise<string | null> {
  if (!urlOrLocalKey) return null;
  if (urlOrLocalKey.startsWith('local://')) {
    return getLocalPageDataUrl(urlOrLocalKey);
  }
  return urlOrLocalKey;
}
