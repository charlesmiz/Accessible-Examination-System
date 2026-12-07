import { useEffect } from 'react';
import { registerSW } from 'virtual:pwa-register';
import { CandidateStationApp } from './station/CandidateStationApp';

/**
 * Default Candidate Station Entry Point (`/`).
 *
 * Opens directly into the independent audio-first Candidate Station.
 * Strictly exposes zero links or controls for Exam Studio, authoring,
 * package export, or administration.
 */
export default function App() {
  useEffect(() => {
    try {
      registerSW({ immediate: true });
    } catch {
      // Ignore in restricted preview contexts
    }
  }, []);

  return <CandidateStationApp />;
}
