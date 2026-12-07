import { ExamQuestion } from '../../types/exam';

/**
 * Unified Importer Plugin Interface for VoiceExam NG Exam Studio.
 *
 * Every format (Paste Text, CSV/Excel, Word .docx, Moodle GIFT, Moodle XML)
 * implements this exact contract: `parse(input) -> Promise<ImporterResult>`.
 *
 * EXTENSION POINT (Phase 3+):
 * To add PDF text extraction or an OPTIONAL AI-assisted importer later,
 * implement `ExamImporterPlugin` in a new file and register it in
 * `src/studio/importers/importerRegistry.ts` without modifying the Wizard
 * or Review Screen.
 */

export interface ImporterInput {
  fileName?: string;
  textContent?: string;
  arrayBuffer?: ArrayBuffer;
}

export interface UnparsedBlock {
  location: string;
  rawText: string;
  reason: string;
}

export interface SkippedImportItem {
  location: string;
  title?: string;
  type: string;
  reason: string;
}

export interface ImporterResult {
  formatId: string;
  formatLabel: string;
  questions: ExamQuestion[];
  unparsedBlocks: UnparsedBlock[];
  skippedItems: SkippedImportItem[];
  warnings: string[];
}

export interface ExamImporterPlugin {
  id: string;
  label: string;
  shortDescription: string;
  acceptedExtensions: string[];
  inputMode: 'text' | 'file';
  parse(input: ImporterInput): Promise<ImporterResult>;
}
