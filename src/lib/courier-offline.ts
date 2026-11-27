export type OfflineCompletion = {
  id: string;
  payload: {
    status: 'DELIVERED';
    completion_notes?: string;
    latitude?: number;
    longitude?: number;
  };
};

export type OfflineState<T> = {
  deliveries: T[];
  pending: OfflineCompletion[];
};

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('rotix-courier-offline', 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore('accounts');
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function readOffline<T>(account: string): Promise<OfflineState<T> | undefined> {
  const db = await openDatabase();
  try {
    return await new Promise((resolve, reject) => {
      const request = db.transaction('accounts', 'readonly').objectStore('accounts').get(account);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  } finally {
    db.close();
  }
}

export async function writeOffline<T>(account: string, state: OfflineState<T>): Promise<void> {
  const db = await openDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('accounts', 'readwrite');
      tx.objectStore('accounts').put(state, account);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}
