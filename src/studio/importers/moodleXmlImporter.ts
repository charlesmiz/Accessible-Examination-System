import { ExamQuestion, OptionLetter, QuestionImageAttachment } from '../../types/exam';
import {
  ExamImporterPlugin,
  ImporterInput,
  ImporterResult,
  SkippedImportItem,
} from './types';

/**
 * Offline Moodle XML importer (.xml) using the browser's built-in DOMParser.
 *
 * Supports:
 * - `<question type="multichoice">` with single answer (`<single>true</single>`)
 * - `<question type="truefalse">`
 *
 * Detects embedded images (`<img>` or base64 `<file>` elements), attaches valid
 * raster images safely, and flags them as requiring a human-written `image_description`.
 *
 * Explicitly skips and reports unsupported question types (essay, matching, numerical,
 * shortanswer, cloze, multi-answer MCQ, description, category).
 */

const OPTION_LETTERS: OptionLetter[] = ['A', 'B', 'C', 'D', 'E'];

function htmlToSafePlainText(rawHtml: string): { text: string; hasImgTag: boolean } {
  const doc = new DOMParser().parseFromString(rawHtml, 'text/html');
  const hasImgTag = doc.querySelectorAll('img').length > 0;
  // Replace <img> tags with a visible [image] marker before reading textContent
  doc.querySelectorAll('img').forEach((img) => {
    const marker = doc.createTextNode(' [image] ');
    img.replaceWith(marker);
  });
  const text = (doc.body.textContent ?? '').replace(/\s+/g, ' ').trim();
  return { text, hasImgTag };
}

function extractEmbeddedRasterImage(qEl: Element): QuestionImageAttachment | undefined {
  const files = Array.from(qEl.querySelectorAll('questiontext > file, file'));
  for (const fileEl of files) {
    const name = (fileEl.getAttribute('name') ?? '').toLowerCase();
    const encoding = (fileEl.getAttribute('encoding') ?? 'base64').toLowerCase();
    const content = (fileEl.textContent ?? '').trim();
    if (!content || encoding !== 'base64') continue;

    let mime = '';
    if (name.endsWith('.png')) mime = 'image/png';
    else if (name.endsWith('.jpg') || name.endsWith('.jpeg')) mime = 'image/jpeg';
    else if (name.endsWith('.gif')) mime = 'image/gif';
    else if (name.endsWith('.webp')) mime = 'image/webp';

    if (mime) {
      return {
        dataUrl: `data:${mime};base64,${content.replace(/\s+/g, '')}`,
        filename: fileEl.getAttribute('name') ?? undefined,
        mimeType: mime,
      };
    }
  }
  return undefined;
}

export const moodleXmlImporter: ExamImporterPlugin = {
  id: 'moodle_xml',
  label: 'Moodle XML (.xml)',
  shortDescription: 'Import Moodle XML exports (single-answer MCQ & True/False); skips unsupported types.',
  acceptedExtensions: ['.xml'],
  inputMode: 'file',

  async parse(input: ImporterInput): Promise<ImporterResult> {
    const rawXml = input.textContent ?? '';
    const questions: ExamQuestion[] = [];
    const skippedItems: SkippedImportItem[] = [];
    const warnings: string[] = [];

    if (!rawXml.trim()) {
      return {
        formatId: 'moodle_xml',
        formatLabel: 'Moodle XML',
        questions: [],
        unparsedBlocks: [],
        skippedItems: [],
        warnings: ['Empty XML file.'],
      };
    }

    const doc = new DOMParser().parseFromString(rawXml, 'application/xml');
    if (doc.querySelector('parsererror')) {
      return {
        formatId: 'moodle_xml',
        formatLabel: 'Moodle XML',
        questions: [],
        unparsedBlocks: [],
        skippedItems: [],
        warnings: ['Invalid XML syntax. Please verify this is a valid Moodle XML export file.'],
      };
    }

    const qElements = Array.from(doc.querySelectorAll('quiz > question, question'));
    if (qElements.length === 0) {
      warnings.push('No <question> elements found in the XML file.');
    }

    qElements.forEach((qEl, idx) => {
      const location = `Question node #${idx + 1}`;
      const rawType = (qEl.getAttribute('type') ?? 'unknown').toLowerCase();
      const nameText = qEl.querySelector('name > text')?.textContent?.trim() || `Item #${idx + 1}`;

      if (rawType === 'category') {
        return; // Moodle category metadata node, silently skip
      }

      if (rawType !== 'multichoice' && rawType !== 'truefalse') {
        skippedItems.push({
          location,
          title: nameText,
          type: rawType,
          reason: `Moodle question type "${rawType}" is not supported in Phase 1 (MCQ and True/False only).`,
        });
        return;
      }

      const rawStemHtml = qEl.querySelector('questiontext > text')?.textContent ?? '';
      const { text: stem, hasImgTag } = htmlToSafePlainText(rawStemHtml);
      const imageAttachment = extractEmbeddedRasterImage(qEl);
      const defaultGrade = Number(qEl.querySelector('defaultgrade')?.textContent ?? '1');
      const marks = Number.isFinite(defaultGrade) && defaultGrade > 0 ? defaultGrade : 1;

      const answerEls = Array.from(qEl.querySelectorAll(':scope > answer'));

      if (rawType === 'truefalse') {
        let correct: OptionLetter | '' = '';
        for (const aEl of answerEls) {
          const frac = Number(aEl.getAttribute('fraction') ?? '0');
          const { text: ansText } = htmlToSafePlainText(aEl.querySelector('text')?.textContent ?? '');
          if (frac >= 99) {
            if (ansText.toLowerCase() === 'true') correct = 'A';
            else if (ansText.toLowerCase() === 'false') correct = 'B';
          }
        }

        const importWarnings: string[] = [];
        if (!correct) {
          importWarnings.push('Could not determine True/False answer key from XML fraction.');
        }
        if (hasImgTag || imageAttachment) {
          importWarnings.push('Image detected in Moodle XML question. Write an image description before approving.');
        }

        questions.push({
          id: `mxml_${questions.length + 1}`,
          type: 'truefalse',
          text: stem,
          options: ['True', 'False'],
          correct,
          marks,
          topic: nameText,
          status: importWarnings.length > 0 ? 'needs_attention' : 'draft',
          importWarnings,
          ...(imageAttachment ? { imageAttachment } : {}),
          source: {
            format: 'moodle_xml',
            fileName: input.fileName ?? 'moodle.xml',
            location,
          },
        });
        return;
      }

      // Multichoice: ensure single-answer mode
      const singleText = (qEl.querySelector('single')?.textContent ?? 'true').trim().toLowerCase();
      if (singleText === 'false' || singleText === '0') {
        skippedItems.push({
          location,
          title: nameText,
          type: 'multichoice (multi-answer)',
          reason: 'Multi-select multiple-choice questions (<single>false</single>) are not supported in Phase 1.',
        });
        return;
      }

      const parsedAnswers = answerEls.map((aEl) => {
        const frac = Number(aEl.getAttribute('fraction') ?? '0');
        const { text: ansText, hasImgTag: optHasImg } = htmlToSafePlainText(
          aEl.querySelector('text')?.textContent ?? ''
        );
        return { text: ansText, fraction: frac, hasImg: optHasImg };
      });

      const fullCreditCount = parsedAnswers.filter((a) => a.fraction >= 99).length;
      if (fullCreditCount > 1) {
        skippedItems.push({
          location,
          title: nameText,
          type: 'multichoice (multiple correct)',
          reason: 'Multiple 100%-credit answers detected; only single-answer MCQs are supported.',
        });
        return;
      }

      const importWarnings: string[] = [];
      let choices = parsedAnswers;
      if (parsedAnswers.length > 5) {
        importWarnings.push(
          `Moodle question had ${parsedAnswers.length} options; trimmed to the first 5 (A–E).`
        );
        choices = parsedAnswers.slice(0, 5);
      }

      const correctIdx = choices.findIndex((c) => c.fraction >= 99);
      const correct: OptionLetter | '' =
        correctIdx >= 0 && correctIdx < OPTION_LETTERS.length ? OPTION_LETTERS[correctIdx] : '';

      if (!correct) {
        importWarnings.push('No 100%-credit answer found in Moodle XML. Select the correct answer manually.');
      }
      if (hasImgTag || imageAttachment || choices.some((c) => c.hasImg)) {
        importWarnings.push(
          'Image detected in Moodle XML question/options. Write a human image description before approving.'
        );
      }

      questions.push({
        id: `mxml_${questions.length + 1}`,
        type: 'mcq',
        text: stem,
        options: choices.map((c) => c.text),
        correct,
        marks,
        topic: nameText,
        status: importWarnings.length > 0 ? 'needs_attention' : 'draft',
        importWarnings,
        ...(imageAttachment ? { imageAttachment } : {}),
        source: {
          format: 'moodle_xml',
          fileName: input.fileName ?? 'moodle.xml',
          location,
        },
      });
    });

    return {
      formatId: 'moodle_xml',
      formatLabel: 'Moodle XML',
      questions,
      unparsedBlocks: [],
      skippedItems,
      warnings,
    };
  },
};
