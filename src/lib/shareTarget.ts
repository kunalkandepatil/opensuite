const SHARE_DB_NAME = 'opensuite-share-target';
const SHARE_STORE_NAME = 'pending-files';

function openShareDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(SHARE_DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(SHARE_STORE_NAME)) {
        db.createObjectStore(SHARE_STORE_NAME, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

/**
 * Reads and clears any PDF files saved by the PWA Share Target service worker handler.
 */
export async function consumeSharedFiles(): Promise<File[]> {
  if (typeof indexedDB === 'undefined') return [];

  let db: IDBDatabase | null = null;
  try {
    db = await openShareDb();
    const database = db;
    return await new Promise<File[]>((resolve) => {
      let settled = false;
      let files: File[] = [];
      const finish = (result: File[]) => {
        if (settled) return;
        settled = true;
        try {
          database.close();
        } catch {
          // ignore
        }
        resolve(result);
      };

      const tx = database.transaction(SHARE_STORE_NAME, 'readwrite');
      const store = tx.objectStore(SHARE_STORE_NAME);
      const getReq = store.get('latest');

      tx.oncomplete = () => finish(files);
      tx.onerror = () => finish([]);
      tx.onabort = () => finish([]);

      getReq.onsuccess = () => {
        const record = getReq.result as { files?: File[] } | undefined;
        files = Array.isArray(record?.files) ? record.files : [];
        if (record) {
          store.delete('latest');
        }
      };

      getReq.onerror = () => finish([]);
    });
  } catch {
    try {
      db?.close();
    } catch {
      // ignore
    }
    return [];
  }
}

