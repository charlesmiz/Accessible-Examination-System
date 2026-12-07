import { AnswerRecord, EventLogEntry, EventLogType } from '../types/exam';

/**
 * Append-only, tamper-evident hash-chained event log module.
 *
 * Each event stores `prevHash` and `hash = SHA-256(prevHash + canonicalEventBody)`.
 * Uses Web Crypto SHA-256 asynchronously (and a deterministic synchronous fallback
 * for immediate state updates, finalized asynchronously via `chainEventLog`).
 * When Station seals `.vxres`, the entire log is verified and finalized with SHA-256
 * hashes from a session-specific genesis hash so Studio can detect any edited,
 * reordered, inserted, or deleted event.
 */

function canonicalizeEventForHash(entry: EventLogEntry, prevHash: string): string {
  return JSON.stringify({
    prevHash,
    seq: entry.seq,
    timestamp: entry.timestamp,
    type: entry.type,
    questionId: entry.questionId ?? null,
    questionNumber: entry.questionNumber ?? null,
    detail: entry.detail ?? null,
    meta: entry.meta ?? null,
  });
}

async function sha256Hex(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  const digest = await window.crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function computeGenesisHash(
  sessionId: string,
  examId: string,
  candidateId: string
): Promise<string> {
  return sha256Hex(`VOICEEXAM-GENESIS-V1|${sessionId}|${examId}|${candidateId}`);
}

/**
 * Synchronously appends a new immutable event entry (preserving Phase 1 API).
 */
export function appendEvent(
  existingLog: EventLogEntry[],
  type: EventLogType,
  payload?: {
    questionId?: string;
    questionNumber?: number;
    detail?: string;
    meta?: Record<string, string | number | boolean | null>;
  }
): EventLogEntry[] {
  const nextSeq = existingLog.length > 0 ? existingLog[existingLog.length - 1].seq + 1 : 1;
  const entry: EventLogEntry = {
    seq: nextSeq,
    timestamp: new Date().toISOString(),
    type,
    ...(payload?.questionId !== undefined ? { questionId: payload.questionId } : {}),
    ...(payload?.questionNumber !== undefined ? { questionNumber: payload.questionNumber } : {}),
    ...(payload?.detail !== undefined ? { detail: payload.detail } : {}),
    ...(payload?.meta !== undefined ? { meta: payload.meta } : {}),
  };
  return [...existingLog, entry];
}

/**
 * Computes and attaches SHA-256 hash chain (`prevHash`, `hash`) across an event log.
 * Called before sealing `.vxres` and during durable checkpoints.
 */
export async function finalizeEventLogHashChain(
  eventLog: EventLogEntry[],
  sessionId: string,
  examId: string,
  candidateId: string
): Promise<{ chainedLog: EventLogEntry[]; genesisHash: string; headHash: string }> {
  const genesisHash = await computeGenesisHash(sessionId, examId, candidateId);
  let prevHash = genesisHash;
  const chainedLog: EventLogEntry[] = [];

  for (const entry of eventLog) {
    const hash = await sha256Hex(canonicalizeEventForHash(entry, prevHash));
    chainedLog.push({
      ...entry,
      prevHash,
      hash,
    });
    prevHash = hash;
  }

  return {
    chainedLog,
    genesisHash,
    headHash: prevHash,
  };
}

export interface EventChainVerificationResult {
  status: 'valid' | 'tampered' | 'missing_events';
  details: string[];
}

/**
 * Verifies a decrypted `.vxres` event log hash chain, sequence continuity,
 * and cross-checks confirmed answers against the logged confirmation events.
 */
export async function verifyEventLogIntegrity(params: {
  eventLog: EventLogEntry[];
  answers: Record<string, AnswerRecord>;
  sessionId: string;
  examId: string;
  candidateId: string;
  expectedHeadHash: string;
}): Promise<EventChainVerificationResult> {
  const { eventLog, answers, sessionId, examId, candidateId, expectedHeadHash } = params;
  const details: string[] = [];

  if (!Array.isArray(eventLog) || eventLog.length === 0) {
    return {
      status: 'missing_events',
      details: ['Event log is empty or missing.'],
    };
  }

  const genesisHash = await computeGenesisHash(sessionId, examId, candidateId);
  let expectedPrev = genesisHash;
  let hasMissing = false;
  let hasTamper = false;

  for (let i = 0; i < eventLog.length; i += 1) {
    const entry = eventLog[i];
    const expectedSeq = i + 1;

    if (entry.seq !== expectedSeq) {
      hasMissing = true;
      details.push(`Sequence gap or reorder at index ${i}: expected seq ${expectedSeq}, found ${entry.seq}.`);
    }

    if (!entry.hash || !entry.prevHash) {
      hasTamper = true;
      details.push(`Event seq ${entry.seq} is missing hash-chain fields.`);
      continue;
    }

    if (entry.prevHash !== expectedPrev) {
      hasTamper = true;
      details.push(`Hash chain broken at seq ${entry.seq} (prevHash mismatch).`);
    }

    const recomputed = await sha256Hex(canonicalizeEventForHash(entry, entry.prevHash));
    if (recomputed !== entry.hash) {
      hasTamper = true;
      details.push(`Event seq ${entry.seq} (${entry.type}) payload hash does not match stored hash.`);
    }

    expectedPrev = entry.hash;
  }

  if (expectedPrev !== expectedHeadHash) {
    hasTamper = true;
    details.push('Final event log head hash does not match sealed chainHeadHash.');
  }

  // Verify every saved answer has at least one matching confirmation/change event in the log
  const confirmedInLog = new Set(
    eventLog
      .filter((e) => (e.type === 'option_confirm' || e.type === 'answer_change') && e.questionId)
      .map((e) => e.questionId as string)
  );

  for (const qId of Object.keys(answers)) {
    if (!confirmedInLog.has(qId)) {
      hasMissing = true;
      details.push(`Answer recorded for question "${qId}" has no matching confirmation event in the log.`);
    }
  }

  // Verify a terminal submit event exists
  const hasSubmitEvent = eventLog.some(
    (e) => e.type === 'submit' || e.type === 'auto_submit' || e.type === 'invigilator_early_end'
  );
  if (!hasSubmitEvent) {
    hasMissing = true;
    details.push('Missing terminal submission event in the event log.');
  }

  if (hasTamper) {
    return { status: 'tampered', details };
  }
  if (hasMissing) {
    return { status: 'missing_events', details };
  }

  return {
    status: 'valid',
    details: [`Verified ${eventLog.length} hash-chained events and answer consistency cleanly.`],
  };
}
