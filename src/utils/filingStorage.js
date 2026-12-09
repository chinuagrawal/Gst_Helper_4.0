import { firebaseConfigured, requireUser } from './firebase.js';
import { saveCloudFiling, restoreCloudFiling, listCloudFilings } from './cloudFilings.js';

export function filingKey(clientId, month, year) {
  return JSON.stringify([clientId, Number(year), Number(month)]);
}

function openDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('gst-helper-filings', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('filings');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function transact(mode, key, value) {
  const db = await openDatabase();
  try {
    return await new Promise((resolve, reject) => {
      const transaction = db.transaction('filings', mode);
      const store = transaction.objectStore('filings');
      const request = mode === 'readonly' ? store.get(key) : store.put(value, key);
      transaction.oncomplete = () => resolve(request.result ?? null);
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error || new Error('Saving was interrupted.'));
    });
  } finally { db.close(); }
}

function bounded(operation) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error('Cloud storage did not respond. Please retry.')), 15000);
  });
  return Promise.race([operation, timeout]).finally(() => clearTimeout(timer));
}

let writes = Promise.resolve();
export function saveFiling(key, value) {
  const uid = firebaseConfigured ? requireUser() : null;
  const next = writes.catch(() => {}).then(() => uid ? saveCloudFiling(key, value, uid) : transact('readwrite', key, value));
  writes = next;
  return next;
}

export async function restoreFiling(key) {
  const uid = firebaseConfigured ? requireUser() : null;
  await bounded(writes).catch(() => {});
  return bounded(uid ? restoreCloudFiling(key, uid) : transact('readonly', key));
}

export async function listFilings() {
  const uid = firebaseConfigured ? requireUser() : null;
  await bounded(writes).catch(() => {});
  if (uid) return listCloudFilings(uid);
  return listLocalFilings();
}

export function flushFilingWrites() { return writes; }

export async function listLocalFilings() {
  const db = await openDatabase();
  try {
    return await new Promise((resolve, reject) => {
      const transaction = db.transaction('filings', 'readonly');
      const request = transaction.objectStore('filings').openCursor();
      const records = [];
      request.onsuccess = () => {
        const cursor = request.result;
        if (cursor) { records.push({ key: cursor.key, saved: cursor.value }); cursor.continue(); }
      };
      transaction.oncomplete = () => resolve(records);
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
  } finally { db.close(); }
}
