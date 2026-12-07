import { ActionName, KeyBinding, KeyMapConfig } from '../types/exam';

/**
 * Single configurable key map architecture.
 *
 * Uses physical key positions (`KeyboardEvent.code`) rather than characters so
 * Caps Lock or OS keyboard layout quirks never disrupt home-row touch typing.
 *
 * To support a USB number pad or custom hardware pad later, only this bindings
 * object needs to be swapped or overridden in `InvigilatorSettings.customKeyBindings`.
 */

export const STANDARD_BINDINGS: Record<ActionName, KeyBinding> = {
  OPTION_A: {
    code: 'KeyA',
    keyLabel: 'A',
    fingerDescription: 'your left little finger',
  },
  OPTION_B: {
    code: 'KeyS',
    keyLabel: 'S',
    fingerDescription: 'your left ring finger',
  },
  OPTION_C: {
    code: 'KeyD',
    keyLabel: 'D',
    fingerDescription: 'your left middle finger',
  },
  OPTION_D: {
    code: 'KeyF',
    keyLabel: 'F (bump)',
    fingerDescription: 'your left index finger, on the key with the raised bump',
  },
  OPTION_E: {
    code: 'KeyG',
    keyLabel: 'G',
    fingerDescription: 'your left index finger reached one key right of the raised bump',
  },
  PREV_QUESTION: {
    code: 'KeyJ',
    keyLabel: 'J (bump)',
    fingerDescription: 'your right index finger, on the key with the raised bump',
  },
  REPEAT_QUESTION: {
    code: 'KeyK',
    keyLabel: 'K',
    fingerDescription: 'your right middle finger',
  },
  NEXT_QUESTION: {
    code: 'KeyL',
    keyLabel: 'L',
    fingerDescription: 'your right ring finger',
  },
  STATUS: {
    code: 'Semicolon',
    keyLabel: ';',
    fingerDescription: 'your right little finger',
  },
  HELP: {
    code: 'Space',
    keyLabel: 'Spacebar',
    fingerDescription: 'either thumb on the long bottom bar',
  },
  SPEED_UP: {
    code: 'Equal',
    altCodes: ['NumpadAdd'],
    keyLabel: '+',
    fingerDescription: 'the plus key on the top right of the keyboard',
  },
  SPEED_DOWN: {
    code: 'Minus',
    altCodes: ['NumpadSubtract'],
    keyLabel: '-',
    fingerDescription: 'the minus key next to plus on the top right',
  },
  SUBMIT_CONFIRM: {
    code: 'Enter',
    altCodes: ['NumpadEnter'],
    keyLabel: 'Enter',
    fingerDescription: 'the Enter key on the right edge of the home row',
  },
};

/**
 * Left-hand mode swaps the two hands:
 * - Right hand selects Options A, B, C, D (J has the raised bump = Option A; H = Option E if 5 options)
 * - Left hand handles Navigation & Status (F has the raised bump = Previous)
 */
export const LEFT_HAND_BINDINGS: Record<ActionName, KeyBinding> = {
  OPTION_A: {
    code: 'KeyJ',
    keyLabel: 'J (bump)',
    fingerDescription: 'your right index finger, on the key with the raised bump',
  },
  OPTION_B: {
    code: 'KeyK',
    keyLabel: 'K',
    fingerDescription: 'your right middle finger',
  },
  OPTION_C: {
    code: 'KeyL',
    keyLabel: 'L',
    fingerDescription: 'your right ring finger',
  },
  OPTION_D: {
    code: 'Semicolon',
    keyLabel: ';',
    fingerDescription: 'your right little finger',
  },
  OPTION_E: {
    code: 'KeyH',
    keyLabel: 'H',
    fingerDescription: 'your right index finger reached one key left of the raised bump',
  },
  PREV_QUESTION: {
    code: 'KeyF',
    keyLabel: 'F (bump)',
    fingerDescription: 'your left index finger, on the key with the raised bump',
  },
  REPEAT_QUESTION: {
    code: 'KeyD',
    keyLabel: 'D',
    fingerDescription: 'your left middle finger',
  },
  NEXT_QUESTION: {
    code: 'KeyS',
    keyLabel: 'S',
    fingerDescription: 'your left ring finger',
  },
  STATUS: {
    code: 'KeyA',
    keyLabel: 'A',
    fingerDescription: 'your left little finger',
  },
  HELP: {
    code: 'Space',
    keyLabel: 'Spacebar',
    fingerDescription: 'either thumb on the long bottom bar',
  },
  SPEED_UP: {
    code: 'Equal',
    altCodes: ['NumpadAdd'],
    keyLabel: '+',
    fingerDescription: 'the plus key on the top right of the keyboard',
  },
  SPEED_DOWN: {
    code: 'Minus',
    altCodes: ['NumpadSubtract'],
    keyLabel: '-',
    fingerDescription: 'the minus key next to plus on the top right',
  },
  SUBMIT_CONFIRM: {
    code: 'Enter',
    altCodes: ['NumpadEnter'],
    keyLabel: 'Enter',
    fingerDescription: 'the Enter key on the right edge of the home row',
  },
};

export function buildKeyMap(
  leftHandMode: boolean,
  customOverrides?: Partial<Record<ActionName, KeyBinding>>
): KeyMapConfig {
  const base = leftHandMode ? LEFT_HAND_BINDINGS : STANDARD_BINDINGS;
  const merged = { ...base };
  if (customOverrides) {
    (Object.keys(customOverrides) as ActionName[]).forEach((action) => {
      const override = customOverrides[action];
      if (override && override.code) {
        merged[action] = override;
      }
    });
  }

  return {
    id: leftHandMode ? 'left-hand-home-row' : 'standard-home-row',
    name: leftHandMode ? 'Left-Hand Mode (Swapped Hands)' : 'Standard Home-Row Layout',
    leftHandMode,
    bindings: merged,
  };
}

/**
 * Resolves a KeyboardEvent to an ActionName using the active KeyMapConfig.
 */
export function resolveKeyAction(
  event: Pick<KeyboardEvent, 'code' | 'key'>,
  keyMap: KeyMapConfig
): ActionName | null {
  const entries = Object.entries(keyMap.bindings) as Array<[ActionName, KeyBinding]>;

  for (const [action, binding] of entries) {
    if (event.code === binding.code) {
      return action;
    }
    if (binding.altCodes && binding.altCodes.includes(event.code)) {
      return action;
    }
  }

  // Fallback check for '+' and '-' on international keyboards where key code may vary
  if (event.key === '+' || event.key === '=') {
    return 'SPEED_UP';
  }
  if (event.key === '-' || event.key === '_') {
    return 'SPEED_DOWN';
  }

  return null;
}

export interface SpokenHelpOptions {
  allowBackwardNavigation?: boolean;
  allowReviewStage?: boolean;
  maxOptions?: number;
}

/**
 * Generates the spoken help guide describing every key by FINGER and POSITION,
 * including Option E for 5-option multiple-choice questions.
 */
export function buildSpokenHelpGuide(
  keyMap: KeyMapConfig,
  helpOptions?: SpokenHelpOptions
): string {
  const b = keyMap.bindings;
  const optionHand = keyMap.leftHandMode ? 'right hand' : 'left hand';
  const navHand = keyMap.leftHandMode ? 'left hand' : 'right hand';

  const parts = [
    'Key guide. Place both hands on the home row, finding the raised bumps under your two index fingers.',
    `Your ${optionHand} chooses answers.`,
    `Option A is ${b.OPTION_A.fingerDescription}.`,
    `Option B is ${b.OPTION_B.fingerDescription}.`,
    `Option C is ${b.OPTION_C.fingerDescription}.`,
    `Option D is ${b.OPTION_D.fingerDescription}.`,
    `Option E, when a question has five options, is ${b.OPTION_E.fingerDescription}.`,
    'On True or False questions, only Option A for True and Option B for False are used.',
    'Press an answer key once to preview the option. Press the same key a second time to confirm and record your choice.',
    `Your ${navHand} controls navigation.`,
    helpOptions?.allowBackwardNavigation === false
      ? 'Previous question navigation is disabled in this examination.'
      : `Previous question is ${b.PREV_QUESTION.fingerDescription}.`,
    `Repeat question and options is ${b.REPEAT_QUESTION.fingerDescription}.`,
    `Next question is ${b.NEXT_QUESTION.fingerDescription}.`,
    `Exam status and time left is ${b.STATUS.fingerDescription}.`,
    `For speech speed, press ${b.SPEED_UP.fingerDescription} to speak faster, or ${b.SPEED_DOWN.fingerDescription} to speak slower.`,
    `Press ${b.SUBMIT_CONFIRM.fingerDescription} to confirm or submit when prompted.`,
    `Press ${b.HELP.fingerDescription} at any time to hear this guide again.`,
  ];

  return parts.join(' ');
}

/**
 * Keys/shortcuts that must be aggressively blocked in candidate mode to prevent
 * accidentally navigating away, refreshing, losing focus, or opening menus.
 */
export function isBlockedBrowserShortcut(event: KeyboardEvent): boolean {
  const blockedCodes = new Set([
    'Tab',
    'Backspace',
    'F1',
    'F2',
    'F3',
    'F4',
    'F5',
    'F6',
    'F7',
    'F8',
    'F9',
    'F10',
    'F11',
    'F12',
    'ContextMenu',
  ]);

  if (blockedCodes.has(event.code)) {
    return true;
  }

  // Block common Ctrl/Meta/Alt browser shortcuts (refresh, close, find, print, history back)
  if (event.ctrlKey || event.metaKey || event.altKey) {
    // Allow Ctrl+Shift+I strictly as the hidden invigilator unlock chord handled separately
    if (event.ctrlKey && event.shiftKey && event.code === 'KeyI') {
      return false;
    }
    return true;
  }

  return false;
}

export const ACTION_LABELS: Record<ActionName, string> = {
  OPTION_A: 'Option A (or True)',
  OPTION_B: 'Option B (or False)',
  OPTION_C: 'Option C',
  OPTION_D: 'Option D',
  OPTION_E: 'Option E (5-option MCQs)',
  PREV_QUESTION: 'Previous Question',
  REPEAT_QUESTION: 'Repeat Question & Options',
  NEXT_QUESTION: 'Next Question / Unanswered',
  STATUS: 'Status & Time Left',
  HELP: 'Help Guide',
  SPEED_UP: 'Speech Faster',
  SPEED_DOWN: 'Speech Slower',
  SUBMIT_CONFIRM: 'Submit Confirmation (Review)',
};
