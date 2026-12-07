/**
 * In-Memory Privacy-Safe Session Event Logger for VoiceExam NG Candidate Station (Stage 1).
 *
 * - Never writes to localStorage, sessionStorage, or IndexedDB.
 * - Explicitly strips any sensitive credential fields (passwords, tokens, secrets)
 *   so raw candidate passwords can never be logged or persisted.
 */

export type StationEventType =
  | 'station_started'
  | 'courses_loaded'
  | 'courses_error'
  | 'course_selected'
  | 'matric_entered'
  | 'auth_attempt'
  | 'auth_success'
  | 'auth_failed'
  | 'auth_connection_error'
  | 'eligibility_checked'
  | 'attempt_ready'
  | 'attempt_started'
  | 'question_fetched'
  | 'question_fetch_failed'
  | 'option_previewed'
  | 'answer_submit_sent'
  | 'answer_acknowledged'
  | 'answer_submit_failed'
  | 'answer_reconciled'
  | 'navigation_prev'
  | 'navigation_next'
  | 'navigation_blocked'
  | 'review_entered'
  | 'time_warning'
  | 'exam_expired'
  | 'submit_confirm_prompted'
  | 'submit_sent'
  | 'submit_confirmed'
  | 'submit_failed'
  | 'submit_reconciled'
  | 'speech_error'
  | 'accessibility_preference_changed';

export interface StationEventEntry {
  id: number;
  timestamp: string;
  type: StationEventType;
  details: Record<string, string | number | boolean | null>;
}

const SENSITIVE_KEY_PATTERN = /password|passwd|pwd|secret|token|credential|auth_header/i;

function sanitizeDetails(
  raw?: Record<string, unknown>
): Record<string, string | number | boolean | null> {
  if (!raw) return {};
  const clean: Record<string, string | number | boolean | null> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (SENSITIVE_KEY_PATTERN.test(key)) {
      continue;
    }
    if (
      typeof value === 'string' ||
      typeof value === 'number' ||
      typeof value === 'boolean' ||
      value === null
    ) {
      clean[key] = value;
    } else if (value !== undefined) {
      clean[key] = String(value);
    }
  }
  return clean;
}

export class StationEventLogger {
  private entries: StationEventEntry[] = [];
  private seq = 0;

  log(type: StationEventType, details?: Record<string, unknown>): StationEventEntry {
    this.seq += 1;
    const entry: StationEventEntry = {
      id: this.seq,
      timestamp: new Date().toISOString(),
      type,
      details: sanitizeDetails(details),
    };
    this.entries.push(entry);
    return entry;
  }

  getEntries(): readonly StationEventEntry[] {
    return this.entries;
  }

  clear(): void {
    this.entries = [];
    this.seq = 0;
  }
}
