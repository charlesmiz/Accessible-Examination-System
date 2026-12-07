import { useCallback, useEffect, useRef, useState } from 'react';
import {
  buildCourseFocusAnnouncement,
  buildCourseListAnnouncement,
  formatCourseCodeForSpeech,
} from '../../accessibility/questionAudioRenderer';
import { speechEngine } from '../../audio/speechEngine';
import { toneEngine } from '../../audio/tones';
import { CbtCourse, ICbtConnector } from '../../cbt/types';
import { StationEventLogger } from '../stationLogger';

interface CourseSelectStageProps {
  connector: ICbtConnector;
  logger: StationEventLogger;
  speechRate: number;
  onCourseConfirmed: (course: CbtCourse) => void;
  onStatusAnnouncement?: (text: string) => void;
}

export function CourseSelectStage({
  connector,
  logger,
  speechRate,
  onCourseConfirmed,
  onStatusAnnouncement,
}: CourseSelectStageProps) {
  const [courses, setCourses] = useState<CbtCourse[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [focusedIndex, setFocusedIndex] = useState(0);
  const [pendingCourseId, setPendingCourseId] = useState<string | null>(null);

  const coursesRef = useRef<CbtCourse[]>([]);
  const focusedIndexRef = useRef(0);
  const pendingCourseIdRef = useRef<string | null>(null);
  const loadingRef = useRef(true);
  const errorRef = useRef<string | null>(null);

  coursesRef.current = courses;
  focusedIndexRef.current = focusedIndex;
  pendingCourseIdRef.current = pendingCourseId;
  loadingRef.current = loading;
  errorRef.current = errorMessage;

  const loadCourses = useCallback(async () => {
    setLoading(true);
    setErrorMessage(null);
    setPendingCourseId(null);
    void speechEngine.speak('Loading available examinations.', { rate: speechRate });

    try {
      const list = await connector.getAvailableCourses();
      setCourses(list);
      setFocusedIndex(0);
      setLoading(false);
      logger.log('courses_loaded', { count: list.length });

      if (list.length === 0) {
        const emptyMsg = 'No examinations are currently available. Press Enter to try again.';
        setErrorMessage(emptyMsg);
        onStatusAnnouncement?.(emptyMsg);
        void speechEngine.speak(emptyMsg, { rate: speechRate });
        return;
      }

      onStatusAnnouncement?.(`Select your examination course. ${list.length} courses listed.`);
      void speechEngine.speakSequence(
        [
          { text: buildCourseListAnnouncement(list) },
          { text: buildCourseFocusAnnouncement(list[0], 0, list.length), pauseBeforeMs: 180 },
        ],
        { rate: speechRate }
      );
    } catch {
      const msg = 'We cannot connect to the examination system. Your examination has not started. Press Enter to try again.';
      setLoading(false);
      setErrorMessage(msg);
      logger.log('courses_error', { reason: 'connection_error' });
      onStatusAnnouncement?.(msg);
      void toneEngine.playErrorTone();
      void speechEngine.speak(msg, { rate: speechRate });
    }
  }, [connector, logger, onStatusAnnouncement, speechRate]);

  useEffect(() => {
    void loadCourses();
  }, [loadCourses]);

  const moveFocus = useCallback(
    (delta: number) => {
      const list = coursesRef.current;
      if (list.length === 0) return;
      const nextIndex = (focusedIndexRef.current + delta + list.length) % list.length;
      setFocusedIndex(nextIndex);
      setPendingCourseId(null);
      void toneEngine.playNavigationTone();
      void speechEngine.speak(
        buildCourseFocusAnnouncement(list[nextIndex], nextIndex, list.length),
        { rate: speechRate }
      );
    },
    [speechRate]
  );

  const handleSelectOrConfirm = useCallback(
    (courseIndex?: number) => {
      const list = coursesRef.current;
      if (list.length === 0) return;

      const idx = courseIndex ?? focusedIndexRef.current;
      const course = list[idx];
      if (!course) return;

      if (idx !== focusedIndexRef.current) {
        setFocusedIndex(idx);
      }

      if (pendingCourseIdRef.current === course.courseId) {
        void toneEngine.playConfirmTone();
        logger.log('course_selected', { courseCode: course.courseCode });
        onCourseConfirmed(course);
        return;
      }

      setPendingCourseId(course.courseId);
      void toneEngine.playNavigationTone();
      const spokenCode = formatCourseCodeForSpeech(course.courseCode);
      void speechEngine.speak(
        `You selected ${spokenCode}. Press Enter to continue.`,
        { rate: speechRate }
      );
    },
    [logger, onCourseConfirmed, speechRate]
  );

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.repeat) return;

      if (loadingRef.current) {
        if (event.code === 'Space' || event.code === 'KeyK') {
          event.preventDefault();
          void speechEngine.speak('Loading available examinations. Please wait.', {
            rate: speechRate,
          });
        }
        return;
      }

      if (errorRef.current) {
        if (event.code === 'Enter' || event.code === 'NumpadEnter') {
          event.preventDefault();
          void loadCourses();
        } else if (event.code === 'Space' || event.code === 'KeyK') {
          event.preventDefault();
          void speechEngine.speak(errorRef.current, { rate: speechRate });
        }
        return;
      }

      const list = coursesRef.current;
      if (list.length === 0) return;

      if (event.code === 'KeyL' || event.code === 'ArrowDown') {
        event.preventDefault();
        moveFocus(1);
        return;
      }

      if (event.code === 'KeyJ' || event.code === 'ArrowUp') {
        event.preventDefault();
        moveFocus(-1);
        return;
      }

      if (event.code === 'KeyK') {
        event.preventDefault();
        const current = list[focusedIndexRef.current];
        if (!current) return;
        if (pendingCourseIdRef.current === current.courseId) {
          const spokenCode = formatCourseCodeForSpeech(current.courseCode);
          void speechEngine.speak(
            `You selected ${spokenCode}. Press Enter to continue, or Escape to cancel.`,
            { rate: speechRate }
          );
        } else {
          void speechEngine.speak(
            buildCourseFocusAnnouncement(current, focusedIndexRef.current, list.length),
            { rate: speechRate }
          );
        }
        return;
      }

      if (event.code === 'Space') {
        event.preventDefault();
        const current = list[focusedIndexRef.current];
        void speechEngine.speakSequence(
          [
            { text: buildCourseListAnnouncement(list) },
            ...(current
              ? [
                  {
                    text: buildCourseFocusAnnouncement(
                      current,
                      focusedIndexRef.current,
                      list.length
                    ),
                    pauseBeforeMs: 180,
                  },
                ]
              : []),
          ],
          { rate: speechRate }
        );
        return;
      }

      if (event.code === 'Enter' || event.code === 'NumpadEnter') {
        event.preventDefault();
        handleSelectOrConfirm();
        return;
      }

      if (event.code === 'Escape') {
        event.preventDefault();
        const current = list[focusedIndexRef.current];
        if (pendingCourseIdRef.current) {
          setPendingCourseId(null);
          void toneEngine.playNavigationTone();
          if (current) {
            void speechEngine.speak(
              `Selection cancelled. ${buildCourseFocusAnnouncement(
                current,
                focusedIndexRef.current,
                list.length
              )}`,
              { rate: speechRate }
            );
          }
        } else if (current) {
          void speechEngine.speak(
            buildCourseFocusAnnouncement(current, focusedIndexRef.current, list.length),
            { rate: speechRate }
          );
        }
      }
    };

    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [handleSelectOrConfirm, loadCourses, moveFocus, speechRate]);

  const focusedCourse = courses[focusedIndex];

  return (
    <main
      className="flex flex-1 flex-col items-center justify-center px-6 py-10"
      aria-labelledby="course-select-heading"
    >
      <div className="w-full max-w-2xl space-y-8">
        <div className="space-y-2 text-center">
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-zinc-400">
            Step 1 of 3 · Course Selection
          </p>
          <h1 id="course-select-heading" className="text-3xl font-bold text-white sm:text-4xl">
            Select Your Examination Course
          </h1>
        </div>

        {loading && (
          <div className="rounded-xl border border-zinc-800 bg-zinc-950 p-10 text-center">
            <p className="text-xl font-semibold text-zinc-200">
              Loading available examinations...
            </p>
          </div>
        )}

        {!loading && errorMessage && (
          <div
            role="alert"
            className="space-y-6 rounded-xl border-2 border-amber-400 bg-zinc-950 p-8 text-center"
          >
            <p className="text-lg font-semibold text-amber-200">{errorMessage}</p>
            <button
              type="button"
              onClick={() => void loadCourses()}
              className="rounded-lg bg-white px-6 py-3 text-base font-bold text-black hover:bg-zinc-200 focus:outline-none focus:ring-4 focus:ring-amber-400"
            >
              Retry Connection (Enter)
            </button>
          </div>
        )}

        {!loading && !errorMessage && courses.length > 0 && (
          <div className="space-y-6">
            <ul className="space-y-3" role="listbox" aria-label="Available examination courses">
              {courses.map((course, idx) => {
                const isFocused = idx === focusedIndex;
                const isPending = pendingCourseId === course.courseId;
                return (
                  <li key={course.courseId}>
                    <button
                      type="button"
                      role="option"
                      aria-selected={isFocused}
                      onClick={() => handleSelectOrConfirm(idx)}
                      className={`flex w-full items-center justify-between rounded-xl border-2 px-6 py-5 text-left transition-colors focus:outline-none focus:ring-4 focus:ring-amber-400 ${
                        isPending
                          ? 'border-emerald-400 bg-emerald-950/50 text-white'
                          : isFocused
                          ? 'border-white bg-zinc-900 text-white'
                          : 'border-zinc-800 bg-zinc-950 text-zinc-300 hover:border-zinc-600'
                      }`}
                    >
                      <div>
                        <p className="font-mono text-2xl font-bold tracking-wider">
                          {course.courseCode}
                        </p>
                        <p className="mt-1 text-sm text-zinc-300">{course.title}</p>
                      </div>
                      <span className="text-sm font-semibold uppercase tracking-wide text-zinc-300">
                        {isPending
                          ? 'Press Enter to confirm'
                          : isFocused
                          ? 'Selected'
                          : ''}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>

            {focusedCourse && pendingCourseId === focusedCourse.courseId && (
              <div className="rounded-xl border border-emerald-500/70 bg-emerald-950/30 p-4 text-center">
                <p className="text-base font-semibold text-emerald-200">
                  Selected {focusedCourse.courseCode}. Press Enter again to continue, or Escape to cancel.
                </p>
              </div>
            )}

            <p className="text-center text-sm text-zinc-400">
              <kbd className="rounded border border-zinc-700 px-1.5 py-0.5 font-mono text-zinc-200">L</kbd> / Down: Next
              {' · '}
              <kbd className="rounded border border-zinc-700 px-1.5 py-0.5 font-mono text-zinc-200">J</kbd> / Up: Previous
              {' · '}
              <kbd className="rounded border border-zinc-700 px-1.5 py-0.5 font-mono text-zinc-200">K</kbd>: Repeat
              {' · '}
              <kbd className="rounded border border-zinc-700 px-1.5 py-0.5 font-mono text-zinc-200">Space</kbd>: All Courses
              {' · '}
              <kbd className="rounded border border-zinc-700 px-1.5 py-0.5 font-mono text-zinc-200">Enter</kbd>: Select / Confirm
            </p>
          </div>
        )}
      </div>
    </main>
  );
}
