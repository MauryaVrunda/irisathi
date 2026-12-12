/**
 * Keeps generated patient heatmaps separate from screening records in localStorage.
 * IndexedDB is private to this app origin; the in-memory map is used when it is unavailable.
 */
export interface ExplainabilityVisual {
  screeningId: string;
  imageToken: string;
  targetClass: number;
  heatmapImage: string;
  overlayImage: string | null;
}

const DATABASE_NAME = 'irisaathi_explainability';
const STORE_NAME = 'visuals';
const memoryCache = new Map<string, ExplainabilityVisual>();
let databasePromise: Promise<IDBDatabase | null> | null = null;

function keyFor(screeningId: string, imageToken: string, targetClass: number): string {
  return `${screeningId}:${imageToken}:${targetClass}`;
}

function openDatabase(): Promise<IDBDatabase | null> {
  if (databasePromise) return databasePromise;
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);

  databasePromise = new Promise((resolve) => {
    const request = indexedDB.open(DATABASE_NAME, 1);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(STORE_NAME)) {
        database.createObjectStore(STORE_NAME, { keyPath: 'key' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => resolve(null);
    request.onblocked = () => resolve(null);
  });
  return databasePromise;
}

export async function saveExplainabilityVisual(visual: ExplainabilityVisual): Promise<void> {
  const key = keyFor(visual.screeningId, visual.imageToken, visual.targetClass);
  memoryCache.set(key, visual);
  // Keep only a small session cache; IndexedDB stores durable images separately.
  while (memoryCache.size > 12) {
    const oldest = memoryCache.keys().next().value;
    if (oldest === undefined) break;
    memoryCache.delete(oldest);
  }

  const database = await openDatabase();
  if (!database) return;
  try {
    await new Promise<void>((resolve) => {
      const transaction = database.transaction(STORE_NAME, 'readwrite');
      transaction.objectStore(STORE_NAME).put({ key, ...visual });
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => resolve();
      transaction.onabort = () => resolve();
    });
  } catch {
    // The in-memory entry remains available for the current screening session.
  }
}

export async function loadExplainabilityVisual(
  screeningId: string,
  imageToken: string,
  targetClass: number
): Promise<ExplainabilityVisual | null> {
  const key = keyFor(screeningId, imageToken, targetClass);
  const cached = memoryCache.get(key);
  if (cached) return cached;

  const database = await openDatabase();
  if (!database) return null;
  try {
    return await new Promise((resolve) => {
      const request = database.transaction(STORE_NAME, 'readonly').objectStore(STORE_NAME).get(key);
      request.onsuccess = () => {
        const stored = request.result as ({ key: string } & ExplainabilityVisual) | undefined;
        if (!stored) return resolve(null);
        const { key: _key, ...visual } = stored;
        memoryCache.set(key, visual);
        resolve(visual);
      };
      request.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}
