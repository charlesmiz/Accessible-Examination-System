import { docxImporter } from './docxImporter';
import { moodleGiftImporter } from './moodleGiftImporter';
import { moodleXmlImporter } from './moodleXmlImporter';
import { pasteTextImporter } from './pasteTextImporter';
import { spreadsheetImporter } from './spreadsheetImporter';
import { ExamImporterPlugin } from './types';

/**
 * Plugin Registry for Exam Studio Importers.
 *
 * Every importer adheres to `ExamImporterPlugin` (`parse(input) -> { questions, warnings, ... }`).
 *
 * FUTURE EXTENSION POINTS (NOT IMPLEMENTED IN PHASE 2):
 * - PDF Text Extraction Plugin (`pdfTextImporter`): extract plain text via local pdf.js
 *   and pipe into `parseStructuredExamText`.
 * - OPTIONAL AI-Assisted Parser Plugin (`optionalAiImporter`): opt-in online helper that
 *   outputs unverified Draft questions flagged `needs_attention` for mandatory human review.
 *   Register new plugins in `IMPORTER_PLUGINS` below — no Wizard or Review UI changes required.
 */
export const IMPORTER_PLUGINS: ExamImporterPlugin[] = [
  pasteTextImporter,
  spreadsheetImporter,
  docxImporter,
  moodleGiftImporter,
  moodleXmlImporter,
];

export function getImporterPlugin(id: string): ExamImporterPlugin | undefined {
  return IMPORTER_PLUGINS.find((p) => p.id === id);
}
