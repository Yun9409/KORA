/**
 * On-device encrypted credential vault for Android APK / personal browser use.
 * Stores a non-extractable AES-GCM 256-bit CryptoKey in IndexedDB and encrypts
 * API/Hub tokens before storing them in IndexedDB (never plaintext in localStorage,
 * and automatically excluded from JSON backup exports).
 */

export interface StoredTokens {
  llmAccessToken: string;
  forgeAccessToken: string;
  comfyAccessToken: string;
  hfToken: string;
  civitaiToken: string;
}

const DB_NAME = 'kora_device_keystore_v1';
const STORE_KEYS = 'keys';
const STORE_VAULT = 'vault';
const MASTER_KEY_ID = 'device_aes_gcm_key';
const VAULT_RECORD_ID = 'api_tokens';

function openKeystoreDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_KEYS)) {
        db.createObjectStore(STORE_KEYS);
      }
      if (!db.objectStoreNames.contains(STORE_VAULT)) {
        db.createObjectStore(STORE_VAULT);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('IndexedDB open failed'));
  });
}

function idbGet<T>(db: IDBDatabase, store: string, key: string): Promise<T | undefined> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, 'readonly');
    const req = tx.objectStore(store).get(key);
    req.onsuccess = () => resolve(req.result as T | undefined);
    req.onerror = () => reject(req.error);
  });
}

function idbPut(db: IDBDatabase, store: string, key: string, value: unknown): Promise<void> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, 'readwrite');
    tx.objectStore(store).put(value, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

function idbDelete(db: IDBDatabase, store: string, key: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, 'readwrite');
    tx.objectStore(store).delete(key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function getOrCreateDeviceKey(db: IDBDatabase): Promise<CryptoKey | null> {
  if (typeof crypto === 'undefined' || !crypto.subtle) return null;
  const existing = await idbGet<CryptoKey>(db, STORE_KEYS, MASTER_KEY_ID);
  if (existing) return existing;

  const generated = await crypto.subtle.generateKey(
    { name: 'AES-GCM', length: 256 },
    false, // non-extractable device key
    ['encrypt', 'decrypt']
  );
  await idbPut(db, STORE_KEYS, MASTER_KEY_ID, generated);
  return generated;
}

export async function saveTokensToDevice(tokens: StoredTokens): Promise<void> {
  if (typeof indexedDB === 'undefined') return;
  try {
    const db = await openKeystoreDb();
    const key = await getOrCreateDeviceKey(db);
    const json = JSON.stringify(tokens);

    if (key && crypto.subtle) {
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const encoded = new TextEncoder().encode(json);
      const cipherBuf = await crypto.subtle.encrypt(
        { name: 'AES-GCM', iv },
        key,
        encoded
      );
      await idbPut(db, STORE_VAULT, VAULT_RECORD_ID, {
        enc: true,
        iv: Array.from(iv),
        ct: Array.from(new Uint8Array(cipherBuf)),
      });
    } else {
      // Fallback for non-HTTPS LAN WebView origins where WebCrypto subtle is restricted
      await idbPut(db, STORE_VAULT, VAULT_RECORD_ID, {
        enc: false,
        raw: json,
      });
    }
    db.close();
  } catch {
    // Fail quietly without crashing UI
  }
}

export async function loadTokensFromDevice(): Promise<Partial<StoredTokens> | null> {
  if (typeof indexedDB === 'undefined') return null;
  try {
    const db = await openKeystoreDb();
    const record = await idbGet<{
      enc?: boolean;
      iv?: number[];
      ct?: number[];
      raw?: string;
    }>(db, STORE_VAULT, VAULT_RECORD_ID);

    if (!record) {
      db.close();
      return null;
    }

    if (record.enc && record.iv && record.ct && crypto?.subtle) {
      const key = await idbGet<CryptoKey>(db, STORE_KEYS, MASTER_KEY_ID);
      if (!key) {
        db.close();
        return null;
      }
      const plainBuf = await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: new Uint8Array(record.iv) },
        key,
        new Uint8Array(record.ct)
      );
      db.close();
      const text = new TextDecoder().decode(plainBuf);
      return JSON.parse(text) as Partial<StoredTokens>;
    }

    if (!record.enc && typeof record.raw === 'string') {
      db.close();
      return JSON.parse(record.raw) as Partial<StoredTokens>;
    }

    db.close();
    return null;
  } catch {
    return null;
  }
}

export async function clearTokensFromDevice(): Promise<void> {
  if (typeof indexedDB === 'undefined') return;
  try {
    const db = await openKeystoreDb();
    await idbDelete(db, STORE_VAULT, VAULT_RECORD_ID);
    db.close();
  } catch {
    // Ignore
  }
}
