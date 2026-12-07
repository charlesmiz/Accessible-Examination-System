import * as XLSX from 'xlsx';
import { ExamQuestion, OptionLetter } from '../../types/exam';
import { ExamImporterPlugin, ImporterInput, ImporterResult, UnparsedBlock } from './types';

/**
 * Offline CSV / Excel (.xlsx, .xls, .csv) importer using locally bundled SheetJS (`xlsx`).
 *
 * Expected columns (case-insensitive):
 * id, type, question, option_a, option_b, option_c, option_d, option_e (optional),
 * correct, spoken_question (optional), spoken_a..spoken_e (optional),
 * image_description (optional), marks (optional), topic (optional)
 */

const OPTION_LETTERS: OptionLetter[] = ['A', 'B', 'C', 'D', 'E'];

function getCell(row: Record<string, unknown>, ...keys: string[]): string {
  for (const key of keys) {
    const val = row[key];
    if (val !== undefined && val !== null && String(val).trim().length > 0) {
      return String(val).trim();
    }
  }
  return '';
}

const FORBIDDEN_HEADER_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const MAX_SPREADSHEET_BYTES = 10 * 1024 * 1024; // 10 MB safety limit

function normalizeHeaders(rawRow: Record<string, unknown>): Record<string, unknown> {
  const normalized: Record<string, unknown> = Object.create(null);
  for (const [k, v] of Object.entries(rawRow)) {
    const cleanKey = k.trim().toLowerCase().replace(/[\s-]+/g, '_');
    if (!cleanKey || FORBIDDEN_HEADER_KEYS.has(cleanKey)) continue;
    normalized[cleanKey] = v;
  }
  return normalized;
}

export const spreadsheetImporter: ExamImporterPlugin = {
  id: 'spreadsheet',
  label: 'CSV / Excel Spreadsheet',
  shortDescription: 'Upload .xlsx or .csv with one question per row (downloadable template included).',
  acceptedExtensions: ['.xlsx', '.xls', '.csv'],
  inputMode: 'file',

  async parse(input: ImporterInput): Promise<ImporterResult> {
    const warnings: string[] = [];
    const questions: ExamQuestion[] = [];
    const unparsedBlocks: UnparsedBlock[] = [];

    if (!input.arrayBuffer && !input.textContent) {
      return {
        formatId: 'spreadsheet',
        formatLabel: 'CSV / Excel',
        questions: [],
        unparsedBlocks: [],
        skippedItems: [],
        warnings: ['No spreadsheet file data provided.'],
      };
    }

    if (input.arrayBuffer && input.arrayBuffer.byteLength > MAX_SPREADSHEET_BYTES) {
      return {
        formatId: 'spreadsheet',
        formatLabel: 'CSV / Excel',
        questions: [],
        unparsedBlocks: [],
        skippedItems: [],
        warnings: ['Spreadsheet file exceeds the 10 MB safety limit.'],
      };
    }

    let workbook: XLSX.WorkBook;
    try {
      const readOpts = {
        cellFormula: false,
        cellHTML: false,
        cellStyles: false,
        sheetStubs: false,
      };
      if (input.arrayBuffer) {
        workbook = XLSX.read(input.arrayBuffer, { ...readOpts, type: 'array' });
      } else {
        workbook = XLSX.read(input.textContent ?? '', { ...readOpts, type: 'string' });
      }
    } catch (err) {
      return {
        formatId: 'spreadsheet',
        formatLabel: 'CSV / Excel',
        questions: [],
        unparsedBlocks: [],
        skippedItems: [],
        warnings: [
          `Could not read spreadsheet file: ${err instanceof Error ? err.message : 'Unknown error'}`,
        ],
      };
    }

    const firstSheetName = workbook.SheetNames[0];
    if (!firstSheetName) {
      return {
        formatId: 'spreadsheet',
        formatLabel: 'CSV / Excel',
        questions: [],
        unparsedBlocks: [],
        skippedItems: [],
        warnings: ['Spreadsheet contains no worksheets.'],
      };
    }

    const sheet = workbook.Sheets[firstSheetName];
    const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: '' });

    if (rows.length === 0) {
      warnings.push('The selected spreadsheet has no data rows beneath the header.');
    }

    rows.forEach((rawRow, idx) => {
      const rowNum = idx + 2; // Row 1 is header
      const location = `Row ${rowNum}`;
      const row = normalizeHeaders(rawRow);

      const questionText = getCell(row, 'question', 'text', 'question_text');
      if (!questionText) {
        // Ignore completely blank trailing rows
        const hasAnyValue = Object.values(row).some((v) => String(v ?? '').trim().length > 0);
        if (hasAnyValue) {
          unparsedBlocks.push({
            location,
            rawText: JSON.stringify(rawRow),
            reason: 'Missing "question" text column value.',
          });
        }
        return;
      }

      const rawId = getCell(row, 'id', 'question_id') || `q${questions.length + 1}`;
      const rawType = getCell(row, 'type', 'question_type').toLowerCase();
      const type: 'mcq' | 'truefalse' =
        rawType === 'truefalse' || rawType === 'true/false' || rawType === 'tf'
          ? 'truefalse'
          : 'mcq';

      const optA = getCell(row, 'option_a', 'a');
      const optB = getCell(row, 'option_b', 'b');
      const optC = getCell(row, 'option_c', 'c');
      const optD = getCell(row, 'option_d', 'd');
      const optE = getCell(row, 'option_e', 'e');

      let options = [optA, optB, optC, optD, optE].filter((o) => o.length > 0);
      if (type === 'truefalse' && options.length === 0) {
        options = ['True', 'False'];
      }

      const spokenOptionsRaw = [
        getCell(row, 'spoken_a'),
        getCell(row, 'spoken_b'),
        getCell(row, 'spoken_c'),
        getCell(row, 'spoken_d'),
        getCell(row, 'spoken_e'),
      ];
      const hasAnySpokenOption = spokenOptionsRaw.some((s) => s.length > 0);
      const optionsSpoken = hasAnySpokenOption
        ? options.map((_, i) => spokenOptionsRaw[i] || undefined)
        : undefined;

      const rawCorrect = getCell(row, 'correct', 'answer', 'correct_answer').toUpperCase();
      let correct: OptionLetter | '' = '';
      if (rawCorrect === 'TRUE' || rawCorrect === 'T') {
        correct = 'A';
      } else if (rawCorrect === 'FALSE' || rawCorrect === 'F') {
        correct = 'B';
      } else if (OPTION_LETTERS.includes(rawCorrect as OptionLetter)) {
        correct = rawCorrect as OptionLetter;
      }

      const importWarnings: string[] = [];
      if (!correct) {
        importWarnings.push(
          rawCorrect
            ? `Unrecognized correct answer "${rawCorrect}". Please choose a valid answer key.`
            : 'Missing answer key in spreadsheet. Never guessed — please select manually.'
        );
      }
      if (options.length < 2) {
        importWarnings.push('Fewer than 2 options found in this row.');
      }

      const spokenQuestion = getCell(row, 'spoken_question', 'spoken');
      const imageDescription = getCell(row, 'image_description', 'diagram_description');
      const topic = getCell(row, 'topic');
      const marksRaw = Number(getCell(row, 'marks'));
      const marks = Number.isFinite(marksRaw) && marksRaw > 0 ? marksRaw : 1;

      questions.push({
        id: rawId,
        type,
        text: questionText,
        ...(spokenQuestion ? { spoken: spokenQuestion } : {}),
        options,
        ...(optionsSpoken ? { optionsSpoken } : {}),
        correct,
        ...(imageDescription ? { imageDescription } : {}),
        marks,
        ...(topic ? { topic } : {}),
        status: importWarnings.length > 0 ? 'needs_attention' : 'draft',
        importWarnings,
        source: {
          format: 'spreadsheet',
          fileName: input.fileName ?? 'spreadsheet',
          location,
        },
      });
    });

    return {
      formatId: 'spreadsheet',
      formatLabel: 'CSV / Excel',
      questions,
      unparsedBlocks,
      skippedItems: [],
      warnings,
    };
  },
};

const TEMPLATE_ROWS = [
  {
    id: 'q1',
    type: 'mcq',
    question: 'Which strong mineral acid has the chemical formula H2SO4?',
    option_a: 'Hydrochloric acid',
    option_b: 'Nitric acid',
    option_c: 'Sulfuric acid',
    option_d: 'Phosphoric acid',
    option_e: '',
    correct: 'C',
    spoken_question: 'Which strong mineral acid has the chemical formula H-two-S-O-four?',
    spoken_a: '',
    spoken_b: '',
    spoken_c: '',
    spoken_d: '',
    spoken_e: '',
    image_description: '',
    marks: 2,
    topic: 'Inorganic Chemistry',
  },
  {
    id: 'q2',
    type: 'truefalse',
    question: 'True or False: The River Niger and River Benue meet at Lokoja.',
    option_a: 'True',
    option_b: 'False',
    option_c: '',
    option_d: '',
    option_e: '',
    correct: 'A',
    spoken_question: '',
    spoken_a: '',
    spoken_b: '',
    spoken_c: '',
    spoken_d: '',
    spoken_e: '',
    image_description: '',
    marks: 1,
    topic: 'Nigerian Geography',
  },
];

/** Generates and downloads a ready-to-use .xlsx or .csv template locally offline via SheetJS. */
export function downloadSpreadsheetTemplate(kind: 'xlsx' | 'csv'): void {
  const worksheet = XLSX.utils.json_to_sheet(TEMPLATE_ROWS);
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, 'ExamQuestions');

  if (kind === 'xlsx') {
    XLSX.writeFile(workbook, 'voiceexam-import-template.xlsx');
  } else {
    const csv = XLSX.utils.sheet_to_csv(worksheet);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'voiceexam-import-template.csv';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
