'use client';
import type { RunResult } from '../puzzle';
import type { PuzzleProgress } from '../../shared/puzzle-contracts';
import type { RecoveryRecord } from '../progress-storage';
import { CopyResult } from './copy-result';
export function ResultPanel({
  legacy = false,
  community = false,
  result,
  record,
  progress,
  compose,
  retry,
  savePrompt,
}: {
  legacy?: boolean;
  community?: boolean;
  result: RunResult | null;
  record: RecoveryRecord | undefined;
  progress: PuzzleProgress | undefined;
  compose: () => Promise<string>;
  retry: () => void;
  /** Offered to guests who are not signed in, after a verified solve. */
  savePrompt?: { open: (mode: 'login' | 'signup') => void; dismiss: () => void } | undefined;
}) {
  const saved = record?.response?.state === 'saved' ? record.response.result : null;
  const metrics = saved?.metrics;
  return (
    <div className="modal-stack result-body">
      <p>
        {saved
          ? `Server result: ${saved.outcome}`
          : result?.outcome === 'timeout'
            ? 'The simulation reached its time limit.'
            : result?.solved
              ? 'The ball held in the goal.'
              : result?.failure === 'water'
                ? 'The ball sank in water.'
                : result?.failure === 'lava'
                  ? 'The ball burnt in lava.'
                  : result?.failure === 'out-of-bounds'
                    ? 'An object left the course. Keep at least part of every object inside the board.'
                    : 'The ball stopped short of the goal.'}
      </p>
      <p role="status">
        {record?.message ??
          (community
            ? 'Awaiting verified community result.'
            : legacy
              ? 'Legacy course'
              : 'Practice — unranked. This result is not submitted.')}
      </p>
      {result && (
        <div className="result-grid">
          <div>
            <strong>{metrics?.forceCost ?? result.forceCost ?? result.tiles}</strong>
            <span>Force cost</span>
          </div>
          <div>
            <strong>{metrics?.tileCount ?? result.tiles}</strong>
            <span>Tiles</span>
          </div>
          <div>
            <strong>{(metrics ? metrics.completionTick / 120 : result.seconds).toFixed(2)}s</strong>
            <span>Ball time</span>
          </div>
        </div>
      )}
      {metrics && <p>Path {(metrics.pathLengthQ / 1024).toFixed(2)}</p>}
      {saved &&
        result &&
        metrics &&
        ((result.forceCost !== undefined && result.forceCost !== metrics.forceCost) ||
          result.tick !== metrics.completionTick ||
          result.solved !== (saved.outcome === 'success')) && (
          <p>
            The verified replay differs from this device’s provisional result. The server values
            above are authoritative.
          </p>
        )}
      {progress && (
        <p>
          Total accepted starts: {progress.attemptsStarted} ·{' '}
          {progress.firstSolveAttempts === null
            ? 'No verified solve yet'
            : `First verified solve: run #${progress.firstSolveAttempts}`}
        </p>
      )}
      {record && record.phase !== 'terminal' && <button onClick={retry}>Retry save</button>}
      {savePrompt && saved?.outcome === 'success' && (
        <section className="result-save" aria-labelledby="result-save-title">
          <h3 id="result-save-title">Save this result to an account</h3>
          <p>
            Log in or create an account to keep this solve on every device. You can also keep
            playing as a guest and add it later.
          </p>
          <div className="result-save-actions">
            <button
              type="button"
              className="result-save-primary"
              onClick={() => savePrompt.open('login')}
            >
              Log in
            </button>
            <button type="button" onClick={() => savePrompt.open('signup')}>
              Sign up
            </button>
            <button type="button" onClick={savePrompt.dismiss}>
              Keep playing
            </button>
          </div>
        </section>
      )}
      <CopyResult compose={compose} />
      <p className="modal-footnote">
        Close this panel, then click the course, choose a force block, or choose Try again to adjust
        your fields.
      </p>
    </div>
  );
}
