import { DEFAULT_PRONUNCIATION_DICTIONARY } from '../config/pronunciation';
import {
  ActiveExamSession,
  EncryptedSessionEnvelope,
  InvigilatorSettings,
  StoredSealedExportRecord,
} from '../types/exam';

/**
 * Offline persistence layer using IndexedDB as primary store with a synchronous
 * localStorage mirror.
 *
 * Why dual-write?
 * IndexedDB provides reliable structured storage for large event logs and exam data,
 * while synchronous localStorage ensures that an abrupt power cut or immediate tab
 * close during a heartbeat or answer confirmation never loses the latest write.
 *
 * Part 4 Security Upgrade:
 * - Encrypted `.vxpkg` sessions are saved ONLY as AES-256-GCM `EncryptedSessionEnvelope` blobs.
 * - Sealed `.vxres` files can be stored purely as ciphertext so the invigilator can re-export
 *   the `.vxres` file later without Station ever being able to read or edit the answers.
 */

const DB_NAME = 'VoiceExamNG_DB';
const DB_VERSION = 1;
const STORE_KV = 'kv_store';

const KEY_ACTIVE_SESSION = 'voiceexam_active_session_v1';
const KEY_ENCRYPTED_SESSION = 'voiceexam_encrypted_session_v2';
const KEY_LAST_COMPLETED = 'voiceexam_last_completed_v1';
const KEY_SEALED_EXPORTS = 'voiceexam_sealed_exports_v1';
const KEY_SETTINGS = 'voiceexam_settings_v1';

export const DEFAULT_SETTINGS: InvigilatorSettings = {
  voiceURI: null,
  speechRate: 1.0,
  leftHandMode: false,
  customKeyBindings: {},
  runPracticeFirst: true,
  invigilatorPin: '1234',
  maxRecoveryMinutes: 15,
  pronunciationDictionary: DEFAULT_PRONUNCIATION_DICTIONARY,
  clearDataAfterExport: true,
};

function openDatabase(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    if (typeof window === 'undefined' || !('indexedDB' in window)) {
      resolve(null);
      return;
    }

    try {
      const request = window.indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE_KV)) {
          db.createObjectStore(STORE_KV);
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbSet<T>(key: string, value: T): Promise<void> {
  const db = await openDatabase();
  if (!db) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_KV, 'readwrite');
      tx.objectStore(STORE_KV).put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

async function idbGet<T>(key: string): Promise<T | null> {
  const db = await openDatabase();
  if (!db) return null;

  return new Promise<T | null>((resolve) => {
    try {
      const tx = db.transaction(STORE_KV, 'readonly');
      const req = tx.objectStore(STORE_KV).get(key);
      req.onsuccess = () => resolve((req.result as T) ?? null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbDelete(key: string): Promise<void> {
  const db = await openDatabase();
  if (!db) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_KV, 'readwrite');
      tx.objectStore(STORE_KV).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

function lsSet<T>(key: string, value: T): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage quota or private browsing fallback
  }
}

function lsGet<T>(key: string): T | null {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function lsDelete(key: string): void {
  try {
    window.localStorage.removeItem(key);
  } catch {
    // Ignore
  }
}

export const examStorage = {
  /** Synchronously mirrors to localStorage and persists to IndexedDB (Phase 1 plain mode). */
  async saveActiveSession(session: ActiveExamSession): Promise<void> {
    lsSet(KEY_ACTIVE_SESSION, session);
    await idbSet(KEY_ACTIVE_SESSION, session);
  },

  /** Loads any unfinished Phase 1 plain session. */
  async loadActiveSession(): Promise<ActiveExamSession | null> {
    const lsSession = lsGet<ActiveExamSession>(KEY_ACTIVE_SESSION);
    const idbSession = await idbGet<ActiveExamSession>(KEY_ACTIVE_SESSION);

    if (lsSession && idbSession) {
      const lsTime = Date.parse(lsSession.lastHeartbeatAt || lsSession.startedAt);
      const idbTime = Date.parse(idbSession.lastHeartbeatAt || idbSession.startedAt);
      return lsTime >= idbTime ? lsSession : idbSession;
    }

    return lsSession ?? idbSession ?? null;
  },

  async clearActiveSession(): Promise<void> {
    lsDelete(KEY_ACTIVE_SESSION);
    await idbDelete(KEY_ACTIVE_SESSION);
  },

  /** Saves an AES-256-GCM encrypted active session envelope (`.vxpkg` mode). */
  async saveEncryptedSessionEnvelope(envelope: EncryptedSessionEnvelope): Promise<void> {
    lsSet(KEY_ENCRYPTED_SESSION, envelope);
    await idbSet(KEY_ENCRYPTED_SESSION, envelope);
  },

  /** Loads any interrupted encrypted session envelope from localStorage / IndexedDB. */
  async loadEncryptedSessionEnvelope(): Promise<EncryptedSessionEnvelope | null> {
    const lsEnv = lsGet<EncryptedSessionEnvelope>(KEY_ENCRYPTED_SESSION);
    const idbEnv = await idbGet<EncryptedSessionEnvelope>(KEY_ENCRYPTED_SESSION);

    if (lsEnv && idbEnv) {
      const lsTime = Date.parse(lsEnv.lastHeartbeatAt || lsEnv.startedAt);
      const idbTime = Date.parse(idbEnv.lastHeartbeatAt || idbEnv.startedAt);
      return lsTime >= idbTime ? lsEnv : idbEnv;
    }

    return lsEnv ?? idbEnv ?? null;
  },

  async clearEncryptedSessionEnvelope(): Promise<void> {
    lsDelete(KEY_ENCRYPTED_SESSION);
    await idbDelete(KEY_ENCRYPTED_SESSION);
  },

  async saveCompletedSession(session: ActiveExamSession): Promise<void> {
    lsSet(KEY_LAST_COMPLETED, session);
    await idbSet(KEY_LAST_COMPLETED, session);
  },

  async loadCompletedSession(): Promise<ActiveExamSession | null> {
    const lsVal = lsGet<ActiveExamSession>(KEY_LAST_COMPLETED);
    if (lsVal) return lsVal;
    return idbGet<ActiveExamSession>(KEY_LAST_COMPLETED);
  },

  async clearCompletedSession(): Promise<void> {
    lsDelete(KEY_LAST_COMPLETED);
    await idbDelete(KEY_LAST_COMPLETED);
  },

  /** Saves an already-sealed `.vxres` ciphertext blob so invigilator can re-export it later. */
  async saveSealedExportRecord(record: StoredSealedExportRecord): Promise<void> {
    const existing = await examStorage.loadSealedExportRecords();
    const filtered = existing.filter((r) => r.resultId !== record.resultId);
    const next = [record, ...filtered].slice(0, 30);
    lsSet(KEY_SEALED_EXPORTS, next);
    await idbSet(KEY_SEALED_EXPORTS, next);
  },

  async loadSealedExportRecords(): Promise<StoredSealedExportRecord[]> {
    const idbVal = await idbGet<StoredSealedExportRecord[]>(KEY_SEALED_EXPORTS);
    const lsVal = lsGet<StoredSealedExportRecord[]>(KEY_SEALED_EXPORTS);
    const list = idbVal ?? lsVal;
    return Array.isArray(list) ? list : [];
  },

  async clearSealedExportRecords(): Promise<void> {
    lsDelete(KEY_SEALED_EXPORTS);
    await idbDelete(KEY_SEALED_EXPORTS);
  },

  async saveSettings(settings: InvigilatorSettings): Promise<void> {
    lsSet(KEY_SETTINGS, settings);
    await idbSet(KEY_SETTINGS, settings);
  },

  async loadSettings(): Promise<InvigilatorSettings> {
    const lsVal = lsGet<Partial<InvigilatorSettings>>(KEY_SETTINGS);
    const idbVal = await idbGet<Partial<InvigilatorSettings>>(KEY_SETTINGS);
    const saved = lsVal ?? idbVal;
    if (!saved) return DEFAULT_SETTINGS;
    return {
      ...DEFAULT_SETTINGS,
      ...saved,
      clearDataAfterExport: saved.clearDataAfterExport ?? true,
      pronunciationDictionary:
        Array.isArray(saved.pronunciationDictionary) && saved.pronunciationDictionary.length > 0
          ? saved.pronunciationDictionary
          : DEFAULT_SETTINGS.pronunciationDictionary,
      customKeyBindings: saved.customKeyBindings ?? {},
    };
  },
};
