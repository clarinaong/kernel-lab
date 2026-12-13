import { useEffect, useRef, useState } from 'react';
import type { Comparison } from '../experiments/store';
import { Button } from '../components/controls';
import { exportSnapshot, serializeJson, serializeCsv } from './serialize';
import { downloadFile, exportFilename } from './download';
import type { ExportFormat } from './download';

export function ExportControls({
  comparison,
  name,
  executionActive = false,
}: {
  comparison: Comparison;
  name?: string;
  executionActive?: boolean;
}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const lock = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const terminal = ['success', 'partial failure', 'cancelled'].includes(
    comparison.status,
  );
  async function download(format: ExportFormat) {
    if (lock.current || !terminal || executionActive) return;
    lock.current = true;
    setPending(true);
    setError('');
    try {
      const snapshot = exportSnapshot(comparison, name);
      // Publish the disabled state before preparing potentially large local files.
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      const contents =
        format === 'json' ? serializeJson(snapshot) : serializeCsv(snapshot);
      downloadFile(
        contents,
        exportFilename(
          snapshot.module,
          snapshot.exportedAt,
          format,
          snapshot.name,
        ),
        format,
      );
    } catch (error) {
      if (mounted.current)
        setError(
          `Export failed: ${error instanceof Error ? error.message : String(error)}`,
        );
    } finally {
      lock.current = false;
      if (mounted.current) setPending(false);
    }
  }
  return (
    <section aria-label="Export experiment" className="space-y-3">
      <p>
        JSON contains the full reproducible workload, settings, and results. CSV
        exports one results-table row per job, including unfinished jobs. CSV
        rates are fractions; text that could be a spreadsheet formula is
        prefixed with an apostrophe. Downloads stay on this device.
      </p>
      <div className="flex flex-wrap gap-3">
        <Button
          disabled={!terminal || executionActive || pending}
          onClick={() => void download('json')}
        >
          Export JSON
        </Button>
        <Button
          disabled={!terminal || executionActive || pending}
          onClick={() => void download('csv')}
        >
          Export CSV
        </Button>
      </div>
      {(!terminal || executionActive) && (
        <p>Exports are available after execution reaches a terminal state.</p>
      )}
      {pending && <p role="status">Preparing local export…</p>}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
