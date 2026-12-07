import mammoth from 'mammoth';
import { QuestionImageAttachment } from '../../types/exam';
import { parseStructuredExamText } from './pasteTextImporter';
import { ExamImporterPlugin, ImporterInput, ImporterResult } from './types';

/**
 * Offline Microsoft Word (.docx) importer using locally bundled `mammoth`.
 *
 * Strategy:
 * - Converts the .docx document to intermediate HTML purely in memory so embedded
 *   images are captured safely (strictly raster PNG/JPEG/GIF/WebP base64 only)
 *   and replaced with positional markers (`[[VOICEEXAM_IMG_N]]`).
 * - Extracts clean plain text using DOMParser (never rendered as raw HTML) while
 *   preserving paragraph/list-item line breaks.
 * - Passes the clean text and extracted image attachments into the exact same
 *   rule-based parser as Paste Text so questions with images are automatically
 *   flagged as requiring a human-written `image_description` (never auto-described).
 */

const ALLOWED_IMAGE_MIMES = new Set(['image/png', 'image/jpeg', 'image/jpg', 'image/gif', 'image/webp']);

function extractPlainLinesFromHtml(html: string): string {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const lines: string[] = [];

  const walk = (node: Node) => {
    if (node.nodeType === Node.ELEMENT_NODE) {
      const el = node as HTMLElement;
      const tag = el.tagName.toLowerCase();

      if (tag === 'img') {
        const marker = el.getAttribute('data-voiceexam-marker');
        if (marker) {
          lines.push(marker);
        }
        return;
      }

      if (tag === 'p' || tag === 'li' || /^h[1-6]$/.test(tag) || tag === 'tr') {
        // Collect inline text & any embedded image markers inside this block
        const parts: string[] = [];
        const collectInline = (child: Node) => {
          if (child.nodeType === Node.TEXT_NODE) {
            parts.push(child.textContent ?? '');
          } else if (child.nodeType === Node.ELEMENT_NODE) {
            const childEl = child as HTMLElement;
            const cTag = childEl.tagName.toLowerCase();
            if (cTag === 'img') {
              const marker = childEl.getAttribute('data-voiceexam-marker');
              if (marker) parts.push(` ${marker} `);
            } else if (cTag === 'br') {
              parts.push('\n');
            } else {
              childEl.childNodes.forEach(collectInline);
            }
          }
        };
        el.childNodes.forEach(collectInline);
        const text = parts.join('').replace(/[ \t]+/g, ' ').trim();
        if (text) {
          lines.push(text);
        }
        return;
      }

      el.childNodes.forEach(walk);
    }
  };

  doc.body.childNodes.forEach(walk);
  return lines.join('\n');
}

export const docxImporter: ExamImporterPlugin = {
  id: 'docx',
  label: 'Microsoft Word (.docx)',
  shortDescription: 'Import lecturer Word documents with rule-based parsing and automatic image flagging.',
  acceptedExtensions: ['.docx'],
  inputMode: 'file',

  async parse(input: ImporterInput): Promise<ImporterResult> {
    if (!input.arrayBuffer) {
      return {
        formatId: 'docx',
        formatLabel: 'Word (.docx)',
        questions: [],
        unparsedBlocks: [],
        skippedItems: [],
        warnings: ['No .docx file buffer provided.'],
      };
    }

    const extractedImages: Record<number, QuestionImageAttachment> = {};
    let imageCounter = 0;
    const warnings: string[] = [];

    try {
      const result = await mammoth.convertToHtml(
        { arrayBuffer: input.arrayBuffer },
        {
          convertImage: mammoth.images.imgElement(async (image) => {
            imageCounter += 1;
            const idx = imageCounter;
            const mime = (image.contentType || 'image/png').toLowerCase();
            if (ALLOWED_IMAGE_MIMES.has(mime)) {
              const base64 = await image.read('base64');
              extractedImages[idx] = {
                dataUrl: `data:${mime};base64,${base64}`,
                mimeType: mime,
                filename: `docx-image-${idx}.${mime.split('/')[1] || 'png'}`,
              };
            } else {
              warnings.push(
                `Skipped unsupported embedded image format (${mime}) in document; marked as [image] so a human description can still be added.`
              );
            }
            return {
              src: '',
              'data-voiceexam-marker': `[[VOICEEXAM_IMG_${idx}]]`,
            } as unknown as { src: string };
          }),
        }
      );

      const plainText = extractPlainLinesFromHtml(result.value);
      const parsed = parseStructuredExamText(plainText, {
        format: 'docx',
        fileName: input.fileName ?? 'document.docx',
        extractedImages,
      });

      return {
        ...parsed,
        warnings: [...warnings, ...parsed.warnings],
      };
    } catch (err) {
      return {
        formatId: 'docx',
        formatLabel: 'Word (.docx)',
        questions: [],
        unparsedBlocks: [],
        skippedItems: [],
        warnings: [
          `Could not extract text from Word document: ${err instanceof Error ? err.message : 'Invalid .docx file'}`,
        ],
      };
    }
  },
};
