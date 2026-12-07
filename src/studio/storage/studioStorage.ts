import { SAMPLE_EXAM } from '../../data/sampleExam';
import { ExamDefinition, StudioUser } from '../../types/exam';
import { DEFAULT_READINESS_CONFIG, ReadinessConfig } from '../readiness/audioReadiness';

/**
 * Offline IndexedDB storage for Exam Studio (users, authored exams, readiness config).
 * Mirrors keys safely in IndexedDB with localStorage fallback so offline work persists
 * across refreshes and restarts.
 */

const STUDIO_DB_NAME = 'VoiceExamNG_Studio_DB';
const STUDIO_DB_VERSION = 1;
const STORE_KV = 'studio_kv';

const KEY_USERS = 'studio_users_v1';
const KEY_EXAMS = 'studio_exams_v1';
const KEY_READINESS_CFG = 'studio_readiness_cfg_v1';

function openStudioDb(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    if (typeof window === 'undefined' || !('indexedDB' in window)) {
      resolve(null);
      return;
    }
    try {
      const req = window.indexedDB.open(STUDIO_DB_NAME, STUDIO_DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_KV)) {
          db.createObjectStore(STORE_KV);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbSet<T>(key: string, value: T): Promise<void> {
  const db = await openStudioDb();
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
  const db = await openStudioDb();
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

function createInitialSeedExam(): ExamDefinition {
  const now = new Date().toISOString();
  return {
    ...SAMPLE_EXAM,
    id: 'studio-sample-bch101',
    courseCode: 'GST 101 / BCH 101',
    department: 'General Studies & Biochemistry',
    practiceRoundEnabled: true,
    maxRecoveryMinutes: 15,
    workflowStatus: 'in_review',
    createdAt: now,
    updatedAt: now,
    candidates: [
      {
        id: 'UNI/2026/BCH/042',
        name: 'Chinedu Okafor',
        extraTimeMinutes: 10,
        defaultSpeechRate: 1.0,
        leftHandMode: false,
      },
      {
        id: 'UNI/2026/BCH/057',
        name: 'Amina Yusuf',
        extraTimeMinutes: 15,
        defaultSpeechRate: 1.15,
        leftHandMode: true,
      },
    ],
    questions: SAMPLE_EXAM.questions.map((q, idx) => ({
      ...q,
      marks: 1,
      topic: idx % 2 === 0 ? 'Nigerian General Studies' : 'Introductory Biochemistry',
      status: idx < 8 ? 'approved' : 'draft',
      source: {
        format: 'json',
        fileName: 'Built-in Phase 1 Sample',
        location: `Question ${idx + 1}`,
      },
    })),
  };
}

export const studioStorage = {
  async loadUsers(): Promise<StudioUser[]> {
    const users = await idbGet<StudioUser[]>(KEY_USERS);
    if (Array.isArray(users)) return users;
    try {
      const raw = window.localStorage.getItem(KEY_USERS);
      if (raw) return JSON.parse(raw) as StudioUser[];
    } catch {
      // Ignore
    }
    return [];
  },

  async saveUsers(users: StudioUser[]): Promise<void> {
    try {
      window.localStorage.setItem(KEY_USERS, JSON.stringify(users));
    } catch {
      // Ignore quota
    }
    await idbSet(KEY_USERS, users);
  },

  async loadExams(): Promise<ExamDefinition[]> {
    const stored = await idbGet<ExamDefinition[]>(KEY_EXAMS);
    if (Array.isArray(stored) && stored.length > 0) return stored;

    try {
      const raw = window.localStorage.getItem(KEY_EXAMS);
      if (raw) {
        const parsed = JSON.parse(raw) as ExamDefinition[];
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      }
    } catch {
      // Ignore
    }

    const seeded = [createInitialSeedExam()];
    await this.saveExams(seeded);
    return seeded;
  },

  async saveExams(exams: ExamDefinition[]): Promise<void> {
    try {
      window.localStorage.setItem(KEY_EXAMS, JSON.stringify(exams));
    } catch {
      // IndexedDB remains authoritative when attachments exceed localStorage limits
    }
    await idbSet(KEY_EXAMS, exams);
  },

  async loadReadinessConfig(): Promise<ReadinessConfig> {
    const saved = await idbGet<Partial<ReadinessConfig>>(KEY_READINESS_CFG);
    return {
      ...DEFAULT_READINESS_CONFIG,
      ...(saved ?? {}),
    };
  },

  async saveReadinessConfig(config: ReadinessConfig): Promise<void> {
    await idbSet(KEY_READINESS_CFG, config);
  },
};
