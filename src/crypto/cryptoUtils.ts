import {
  computeGenesisHash,
  finalizeEventLogHashChain,
  verifyEventLogIntegrity,
} from '../logging/eventLog';
import {
  ActiveExamSession,
  CURRENT_EXAM_SCHEMA_VERSION,
  CURRENT_PACKAGE_FORMAT_VERSION,
  CURRENT_RESULTS_FORMAT_VERSION,
  EncryptedSessionEnvelope,
  ExamDefinition,
  ExamResultsKeyPairJwk,
  PronunciationEntry,
  ResultIntegrityStatus,
  SealedResultsFile,
  VoiceExamPackage,
} from '../types/exam';

/**
 * Offline Web Crypto API Engine for VoiceExam NG (Part 4).
 *
 * Provides:
 * 1. Local Studio user password hashing (PBKDF2-SHA256, 210,000 iterations).
 * 2. Random unambiguous Exam Code generation (3 groups of 4 characters, e.g. K7M9-P4X2-R8W5).
 * 3. Per-exam RSA-OAEP (2048-bit, SHA-256) keypair generation for sealed results.
 * 4. `.vxpkg` (v2) AES-256-GCM exam package encryption & decryption with SHA-256 content hash,
 *    advisory time-window checks (`notBefore` / `expiresAt`), and answer-key stripping.
 * 5. `.vxres` (v1) hybrid RSA-OAEP + AES-256-GCM sealed results creation & Studio verification.
 * 6. Encrypted IndexedDB autosave envelopes for active Station sessions (power-cut safe).
 */

const AUTH_PBKDF2_ITERATIONS = 210000;
const PACKAGE_PBKDF2_ITERATIONS = 310000;
const SESSION_PBKDF2_ITERATIONS = 150000;

// Unambiguous Crockford-like alphabet (omits 0, O, 1, I, L to avoid reading/typing errors)
const EXAM_CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

export async function sha256HexString(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  const digest = await window.crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/** Generates a cryptographically random 3-group-of-4 Exam Code (e.g., `K7M9-P4X2-R8W5`). */
export function generateExamCode(): string {
  const randomBytes = window.crypto.getRandomValues(new Uint8Array(12));
  const chars = Array.from(randomBytes, (b) => EXAM_CODE_ALPHABET[b % EXAM_CODE_ALPHABET.length]);
  return `${chars.slice(0, 4).join('')}-${chars.slice(4, 8).join('')}-${chars.slice(8, 12).join('')}`;
}

export function normalizeExamCodeInput(code: string): string {
  return code.trim().toUpperCase().replace(/\s+/g, '');
}

async function derivePbkdf2Bits(password: string, salt: Uint8Array, iterations: number): Promise<Uint8Array> {
  const enc = new TextEncoder();
  const baseKey = await window.crypto.subtle.importKey(
    'raw',
    enc.encode(password),
    { name: 'PBKDF2' },
    false,
    ['deriveBits']
  );

  const bits = await window.crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: salt as BufferSource,
      iterations,
      hash: 'SHA-256',
    },
    baseKey,
    256
  );

  return new Uint8Array(bits);
}

async function deriveAesKey(passphrase: string, salt: Uint8Array, iterations: number): Promise<CryptoKey> {
  const enc = new TextEncoder();
  const baseKey = await window.crypto.subtle.importKey(
    'raw',
    enc.encode(passphrase),
    { name: 'PBKDF2' },
    false,
    ['deriveKey']
  );

  return window.crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: salt as BufferSource,
      iterations,
      hash: 'SHA-256',
    },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

/* ============================================================================
 * 1. STUDIO LOCAL USER PASSWORD HASHING
 * ========================================================================== */

export async function hashPassword(password: string): Promise<string> {
  const salt = window.crypto.getRandomValues(new Uint8Array(16));
  const derived = await derivePbkdf2Bits(password, salt, AUTH_PBKDF2_ITERATIONS);
  return `pbkdf2$${AUTH_PBKDF2_ITERATIONS}$${bytesToBase64(salt)}$${bytesToBase64(derived)}`;
}

export async function verifyPassword(password: string, storedHash: string): Promise<boolean> {
  const parts = storedHash.split('$');
  if (parts.length !== 4 || parts[0] !== 'pbkdf2') return false;
  const iterations = Number(parts[1]);
  if (!Number.isFinite(iterations) || iterations < 10000) return false;

  try {
    const salt = base64ToBytes(parts[2]);
    const expected = base64ToBytes(parts[3]);
    const actual = await derivePbkdf2Bits(password, salt, iterations);
    return constantTimeEqual(actual, expected);
  } catch {
    return false;
  }
}

/* ============================================================================
 * 2. PER-EXAM RSA-OAEP KEYPAIR FOR SEALED RESULTS (4c)
 * ========================================================================== */

export async function generateResultsKeyPair(): Promise<ExamResultsKeyPairJwk> {
  const keyPair = await window.crypto.subtle.generateKey(
    {
      name: 'RSA-OAEP',
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: 'SHA-256',
    },
    true,
    ['encrypt', 'decrypt']
  );

  const [publicKeyJwk, privateKeyJwk] = await Promise.all([
    window.crypto.subtle.exportKey('jwk', keyPair.publicKey),
    window.crypto.subtle.exportKey('jwk', keyPair.privateKey),
  ]);

  return {
    keyId: `rk-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    algorithm: 'RSA-OAEP',
    hash: 'SHA-256',
    publicKeyJwk,
    privateKeyJwk,
    createdAt: new Date().toISOString(),
  };
}

/* ============================================================================
 * 3. ENCRYPTED EXAM PACKAGE (.vxpkg v2) EXPORT & DECRYPT (4a & 4b)
 * ========================================================================== */

export interface VxPkgPlainPayload {
  schemaVersion: number;
  packageId: string;
  exam: ExamDefinition;
  pronunciationDictionary?: PronunciationEntry[];
}

/**
 * Encrypts an Approved exam into a single `.vxpkg` package using AES-256-GCM.
 *
 * Security properties:
 * - Strips all `correct` answer keys, `resultsKeyPair` private keys, internal `notes`,
 *   and prior `importedResults` so Station NEVER receives answer keys.
 * - Derives AES-256-GCM key from the provided random Exam Code via PBKDF2-SHA256 (310,000 iters).
 * - Exam Code is NOT stored in the package.
 * - Includes SHA-256 content hash and Studio's RSA-OAEP public key in the header.
 */
export async function encryptExamPackage(
  exam: ExamDefinition,
  examCode: string,
  options: {
    resultsKeyPair: ExamResultsKeyPairJwk;
    exportedBy?: string;
    pronunciationDictionary?: PronunciationEntry[];
    notBefore?: string;
    expiresAt?: string;
  }
): Promise<VoiceExamPackage> {
  const normalizedCode = normalizeExamCodeInput(examCode);
  if (normalizedCode.length < 6) {
    throw new Error('Exam code must be at least 6 characters long.');
  }

  const packageId = `vxpkg-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const examId = exam.id || `exam-${Date.now()}`;

  // Strip answer keys (`correct`), Studio private keys, setter notes, and previous results
  const stationSafeExam: ExamDefinition = {
    schemaVersion: CURRENT_EXAM_SCHEMA_VERSION,
    id: examId,
    title: exam.title,
    courseCode: exam.courseCode,
    department: exam.department,
    durationMinutes: exam.durationMinutes,
    instructions: exam.instructions,
    practiceRoundEnabled: exam.practiceRoundEnabled ?? true,
    maxRecoveryMinutes: exam.maxRecoveryMinutes ?? 15,
    candidates: exam.candidates ?? [],
    questions: exam.questions.map((q) => ({
      id: q.id,
      type: q.type,
      text: q.text,
      ...(q.spoken ? { spoken: q.spoken } : {}),
      options: q.options,
      ...(q.optionsSpoken ? { optionsSpoken: q.optionsSpoken } : {}),
      // Answer key deliberately stripped before delivery to Station!
      correct: '',
      ...(q.audio ? { audio: q.audio } : {}),
      ...(q.imageDescription ? { imageDescription: q.imageDescription } : {}),
      ...(q.diagramDescription ? { diagramDescription: q.diagramDescription } : {}),
      ...(q.marks ? { marks: q.marks } : {}),
      ...(q.topic ? { topic: q.topic } : {}),
    })),
  };

  const payload: VxPkgPlainPayload = {
    schemaVersion: CURRENT_EXAM_SCHEMA_VERSION,
    packageId,
    exam: stationSafeExam,
    pronunciationDictionary: options.pronunciationDictionary,
  };

  const canonicalPayloadJson = JSON.stringify(payload);
  const contentHash = await sha256HexString(canonicalPayloadJson);

  const salt = window.crypto.getRandomValues(new Uint8Array(16));
  const iv = window.crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveAesKey(normalizedCode, salt, PACKAGE_PBKDF2_ITERATIONS);

  const encryptedBuf = await window.crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    new TextEncoder().encode(canonicalPayloadJson)
  );

  return {
    format: 'voiceexam-encrypted-package',
    version: CURRENT_PACKAGE_FORMAT_VERSION,
    schemaVersion: CURRENT_EXAM_SCHEMA_VERSION,
    packageId,
    header: {
      examId,
      title: exam.title,
      courseCode: exam.courseCode,
      department: exam.department,
      durationMinutes: exam.durationMinutes,
      questionCount: exam.questions.length,
      candidateCount: exam.candidates?.length ?? 0,
      practiceRoundEnabled: exam.practiceRoundEnabled ?? true,
      maxRecoveryMinutes: exam.maxRecoveryMinutes ?? 15,
      createdAt: new Date().toISOString(),
      exportedBy: options.exportedBy,
      ...(options.notBefore ? { notBefore: options.notBefore } : {}),
      ...(options.expiresAt ? { expiresAt: options.expiresAt } : {}),
      contentHash,
      resultsPublicKeyJwk: options.resultsKeyPair.publicKeyJwk,
      resultsKeyId: options.resultsKeyPair.keyId,
    },
    kdf: {
      algorithm: 'PBKDF2',
      hash: 'SHA-256',
      iterations: PACKAGE_PBKDF2_ITERATIONS,
      salt: bytesToBase64(salt),
    },
    cipher: {
      algorithm: 'AES-GCM',
      iv: bytesToBase64(iv),
      ciphertext: bytesToBase64(new Uint8Array(encryptedBuf)),
    },
  };
}

export function isEncryptedExamPackage(raw: unknown): raw is VoiceExamPackage {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
  const obj = raw as Record<string, unknown>;
  return (
    obj.format === 'voiceexam-encrypted-package' &&
    obj.version === 2 &&
    typeof obj.header === 'object' &&
    typeof obj.kdf === 'object' &&
    typeof obj.cipher === 'object'
  );
}

/**
 * Checks optional advisory `notBefore` and `expiresAt` window in `.vxpkg` header.
 */
export function checkPackageTimeWindow(pkg: VoiceExamPackage, nowMs = Date.now()): {
  allowed: boolean;
  reason?: string;
} {
  if (pkg.header.notBefore) {
    const nb = Date.parse(pkg.header.notBefore);
    if (Number.isFinite(nb) && nowMs < nb) {
      return {
        allowed: false,
        reason: `This exam package cannot be opened before ${new Date(nb).toLocaleString()}.`,
      };
    }
  }
  if (pkg.header.expiresAt) {
    const exp = Date.parse(pkg.header.expiresAt);
    if (Number.isFinite(exp) && nowMs > exp) {
      return {
        allowed: false,
        reason: `This exam package expired on ${new Date(exp).toLocaleString()} and can no longer be opened.`,
      };
    }
  }
  return { allowed: true };
}

/**
 * Decrypts a `.vxpkg` file in memory using the Exam Code, checks the advisory time window,
 * and verifies the SHA-256 content hash.
 */
export async function decryptExamPackage(
  pkg: VoiceExamPackage,
  examCode: string
): Promise<VxPkgPlainPayload> {
  const windowCheck = checkPackageTimeWindow(pkg);
  if (!windowCheck.allowed) {
    throw new Error(windowCheck.reason);
  }

  const normalizedCode = normalizeExamCodeInput(examCode);
  if (!normalizedCode) {
    throw new Error('Enter the exam code provided by the exam officer.');
  }

  let decodedJson: string;
  try {
    const salt = base64ToBytes(pkg.kdf.salt);
    const iv = base64ToBytes(pkg.cipher.iv);
    const ciphertext = base64ToBytes(pkg.cipher.ciphertext);
    const key = await deriveAesKey(normalizedCode, salt, pkg.kdf.iterations);

    const decryptedBuf = await window.crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: iv as BufferSource },
      key,
      ciphertext as BufferSource
    );
    decodedJson = new TextDecoder().decode(decryptedBuf);
  } catch {
    throw new Error('Incorrect exam code or tampered package file.');
  }

  // Verify SHA-256 content hash against header
  const actualHash = await sha256HexString(decodedJson);
  if (actualHash !== pkg.header.contentHash) {
    throw new Error('Package integrity check failed: content hash does not match.');
  }

  const parsed = JSON.parse(decodedJson) as VxPkgPlainPayload;
  if (!parsed || !parsed.exam || !Array.isArray(parsed.exam.questions)) {
    throw new Error('Decrypted exam package is malformed.');
  }
  return parsed;
}

/* ============================================================================
 * 4. SEALED RESULTS (.vxres v1) — HYBRID RSA-OAEP + AES-256-GCM (4c)
 * ========================================================================== */

interface SealedResultsInnerPayload {
  formatVersion: number;
  sessionId: string;
  packageId: string;
  examId: string;
  examTitle: string;
  courseCode?: string;
  candidate: ActiveExamSession['candidate'];
  startedAt: string;
  submittedAt: string;
  submissionReason: ActiveExamSession['submissionReason'];
  totalDurationSeconds: number;
  elapsedActiveSeconds: number;
  answers: ActiveExamSession['answers'];
  interruptions: ActiveExamSession['interruptions'];
  eventLog: ActiveExamSession['eventLog'];
  genesisHash: string;
  chainHeadHash: string;
}

/**
 * Seals completed candidate results into a `.vxres` file encrypted to Studio's RSA-OAEP public key.
 * Once sealed, Station cannot decrypt, read back, or edit the results.
 */
export async function sealResultsVxRes(session: ActiveExamSession): Promise<SealedResultsFile> {
  if (!session.resultsPublicKeyJwk || !session.resultsKeyId) {
    throw new Error('Missing Studio results public key; cannot seal results.');
  }

  const examId = session.exam.id || 'unknown-exam';
  const packageId = session.packageId || 'unknown-package';
  const submittedAt = session.submittedAt || new Date().toISOString();

  // Finalize SHA-256 tamper-evident hash chain over the complete event log
  const { chainedLog, genesisHash, headHash } = await finalizeEventLogHashChain(
    session.eventLog,
    session.sessionId,
    examId,
    session.candidate.id
  );

  const innerPayload: SealedResultsInnerPayload = {
    formatVersion: CURRENT_RESULTS_FORMAT_VERSION,
    sessionId: session.sessionId,
    packageId,
    examId,
    examTitle: session.exam.title,
    courseCode: session.exam.courseCode,
    candidate: session.candidate,
    startedAt: session.startedAt,
    submittedAt,
    submissionReason: session.submissionReason ?? 'candidate_submit',
    totalDurationSeconds: session.totalDurationSeconds,
    elapsedActiveSeconds: session.elapsedActiveSeconds,
    answers: session.answers,
    interruptions: session.interruptions,
    eventLog: chainedLog,
    genesisHash,
    chainHeadHash: headHash,
  };

  // Generate fresh ephemeral AES-256-GCM key for this candidate's results
  const ephemeralAesKey = await window.crypto.subtle.generateKey(
    { name: 'AES-GCM', length: 256 },
    true,
    ['encrypt']
  );
  const rawAesKeyBytes = new Uint8Array(await window.crypto.subtle.exportKey('raw', ephemeralAesKey));

  const iv = window.crypto.getRandomValues(new Uint8Array(12));
  const encryptedPayloadBuf = await window.crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    ephemeralAesKey,
    new TextEncoder().encode(JSON.stringify(innerPayload))
  );

  // Wrap the ephemeral AES key with Studio's RSA-OAEP public key
  const rsaPublicKey = await window.crypto.subtle.importKey(
    'jwk',
    session.resultsPublicKeyJwk,
    { name: 'RSA-OAEP', hash: 'SHA-256' },
    false,
    ['encrypt']
  );
  const wrappedKeyBuf = await window.crypto.subtle.encrypt(
    { name: 'RSA-OAEP' },
    rsaPublicKey,
    rawAesKeyBytes
  );

  return {
    format: 'voiceexam-sealed-results',
    version: CURRENT_RESULTS_FORMAT_VERSION,
    resultId: `vxres-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    header: {
      examId,
      packageId,
      examTitle: session.exam.title,
      courseCode: session.exam.courseCode,
      candidateId: session.candidate.id,
      candidateName: session.candidate.name,
      resultsKeyId: session.resultsKeyId,
      sealedAt: submittedAt,
    },
    crypto: {
      keyWrapAlgorithm: 'RSA-OAEP',
      keyWrapHash: 'SHA-256',
      wrappedAesKey: bytesToBase64(new Uint8Array(wrappedKeyBuf)),
      cipherAlgorithm: 'AES-GCM',
      iv: bytesToBase64(iv),
      ciphertext: bytesToBase64(new Uint8Array(encryptedPayloadBuf)),
    },
  };
}

export function isSealedResultsFile(raw: unknown): raw is SealedResultsFile {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
  const obj = raw as Record<string, unknown>;
  return (
    obj.format === 'voiceexam-sealed-results' &&
    obj.version === 1 &&
    typeof obj.header === 'object' &&
    typeof obj.crypto === 'object'
  );
}

export interface UnsealedVerificationOutput {
  integrityStatus: ResultIntegrityStatus;
  integrityDetails: string[];
  session?: ActiveExamSession;
}

/**
 * Unseals and verifies a `.vxres` file inside Studio using the exam's RSA-OAEP private key.
 * Detects ciphertext tampering, wrong exam key, header mismatch, broken hash chains,
 * and missing/deleted events.
 */
export async function unsealAndVerifyVxRes(
  sealed: SealedResultsFile,
  exam: ExamDefinition
): Promise<UnsealedVerificationOutput> {
  if (!exam.resultsKeyPair?.privateKeyJwk) {
    return {
      integrityStatus: 'tampered',
      integrityDetails: ['This exam does not have a Studio decryption keypair stored on this device.'],
    };
  }

  let inner: SealedResultsInnerPayload;
  try {
    const rsaPrivateKey = await window.crypto.subtle.importKey(
      'jwk',
      exam.resultsKeyPair.privateKeyJwk,
      { name: 'RSA-OAEP', hash: 'SHA-256' },
      false,
      ['decrypt']
    );

    const wrappedKeyBytes = base64ToBytes(sealed.crypto.wrappedAesKey);
    const rawAesKeyBuf = await window.crypto.subtle.decrypt(
      { name: 'RSA-OAEP' },
      rsaPrivateKey,
      wrappedKeyBytes as BufferSource
    );

    const aesKey = await window.crypto.subtle.importKey(
      'raw',
      rawAesKeyBuf,
      { name: 'AES-GCM' },
      false,
      ['decrypt']
    );

    const iv = base64ToBytes(sealed.crypto.iv);
    const ciphertext = base64ToBytes(sealed.crypto.ciphertext);
    const plaintextBuf = await window.crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: iv as BufferSource },
      aesKey,
      ciphertext as BufferSource
    );

    inner = JSON.parse(new TextDecoder().decode(plaintextBuf)) as SealedResultsInnerPayload;
  } catch {
    return {
      integrityStatus: 'tampered',
      integrityDetails: [
        'Cryptographic decryption failed: the .vxres file was tampered with, corrupted, or belongs to a different exam keypair.',
      ],
    };
  }

  // Verify header fields match the encrypted payload (catches header tampering)
  const headerMismatch: string[] = [];
  if (inner.candidate.id !== sealed.header.candidateId) {
    headerMismatch.push('Candidate ID in file header does not match encrypted payload.');
  }
  if (inner.examId !== sealed.header.examId) {
    headerMismatch.push('Exam ID in file header does not match encrypted payload.');
  }
  const expectedGenesis = await computeGenesisHash(inner.sessionId, inner.examId, inner.candidate.id);
  if (inner.genesisHash !== expectedGenesis) {
    headerMismatch.push('Event-log genesis hash does not match session identity.');
  }

  // Verify SHA-256 hash chain and event completeness
  const chainCheck = await verifyEventLogIntegrity({
    eventLog: inner.eventLog,
    answers: inner.answers,
    sessionId: inner.sessionId,
    examId: inner.examId,
    candidateId: inner.candidate.id,
    expectedHeadHash: inner.chainHeadHash,
  });

  // Reconstruct ActiveExamSession paired with Studio's authoritative exam (including answer keys!)
  const session: ActiveExamSession = {
    sessionId: inner.sessionId,
    packageId: inner.packageId,
    exam,
    candidate: inner.candidate,
    phase: 'SUBMITTED',
    currentQuestionIndex: 0,
    totalDurationSeconds: inner.totalDurationSeconds,
    elapsedActiveSeconds: inner.elapsedActiveSeconds,
    announcedTimeWarnings: [],
    answers: inner.answers,
    eventLog: inner.eventLog,
    interruptions: inner.interruptions,
    startedAt: inner.startedAt,
    lastHeartbeatAt: inner.submittedAt,
    submittedAt: inner.submittedAt,
    submissionReason: inner.submissionReason,
  };

  if (headerMismatch.length > 0) {
    return {
      integrityStatus: 'tampered',
      integrityDetails: [...headerMismatch, ...chainCheck.details],
      session,
    };
  }

  return {
    integrityStatus: chainCheck.status,
    integrityDetails: chainCheck.details,
    session,
  };
}

/* ============================================================================
 * 5. ENCRYPTED AUTOSAVE IN STATION INDEXEDDB (4b)
 * ========================================================================== */

/**
 * Encrypts an active Station exam session (questions, confirmed answers, event log)
 * using AES-256-GCM derived from the Exam Code so autosaved data in IndexedDB is never plaintext.
 */
export async function encryptSessionEnvelope(
  session: ActiveExamSession,
  examCode: string
): Promise<EncryptedSessionEnvelope> {
  const normalizedCode = normalizeExamCodeInput(examCode);
  const salt = window.crypto.getRandomValues(new Uint8Array(16));
  const iv = window.crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveAesKey(
    `${normalizedCode}|${session.packageId ?? session.sessionId}`,
    salt,
    SESSION_PBKDF2_ITERATIONS
  );

  const encryptedBuf = await window.crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    new TextEncoder().encode(JSON.stringify(session))
  );

  return {
    format: 'voiceexam-encrypted-session',
    version: 1,
    sessionId: session.sessionId,
    packageId: session.packageId ?? session.sessionId,
    examTitle: session.exam.title,
    candidate: session.candidate,
    currentQuestionIndex: session.currentQuestionIndex,
    totalQuestions: session.exam.questions.length,
    answeredCount: Object.keys(session.answers).length,
    totalDurationSeconds: session.totalDurationSeconds,
    elapsedActiveSeconds: session.elapsedActiveSeconds,
    lastHeartbeatAt: session.lastHeartbeatAt,
    startedAt: session.startedAt,
    kdf: {
      algorithm: 'PBKDF2',
      hash: 'SHA-256',
      iterations: SESSION_PBKDF2_ITERATIONS,
      salt: bytesToBase64(salt),
    },
    cipher: {
      algorithm: 'AES-GCM',
      iv: bytesToBase64(iv),
      ciphertext: bytesToBase64(new Uint8Array(encryptedBuf)),
    },
  };
}

export async function decryptSessionEnvelope(
  envelope: EncryptedSessionEnvelope,
  examCode: string
): Promise<ActiveExamSession> {
  const normalizedCode = normalizeExamCodeInput(examCode);
  if (!normalizedCode) {
    throw new Error('Enter the Exam Code to decrypt the interrupted session.');
  }
  try {
    const salt = base64ToBytes(envelope.kdf.salt);
    const iv = base64ToBytes(envelope.cipher.iv);
    const ciphertext = base64ToBytes(envelope.cipher.ciphertext);
    const key = await deriveAesKey(
      `${normalizedCode}|${envelope.packageId}`,
      salt,
      envelope.kdf.iterations
    );

    const decryptedBuf = await window.crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: iv as BufferSource },
      key,
      ciphertext as BufferSource
    );
    return JSON.parse(new TextDecoder().decode(decryptedBuf)) as ActiveExamSession;
  } catch {
    throw new Error('Incorrect Exam Code — could not unlock the saved session.');
  }
}

export function isEncryptedSessionEnvelope(raw: unknown): raw is EncryptedSessionEnvelope {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
  const obj = raw as Record<string, unknown>;
  return obj.format === 'voiceexam-encrypted-session' && obj.version === 1;
}
