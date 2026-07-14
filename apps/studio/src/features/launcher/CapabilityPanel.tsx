import { useSystem } from '../../stores/system';
import { WORKER_NAMES } from '../../platform/workers';

function Dot({ ok, warn }: { ok: boolean; warn?: boolean }) {
  const cls = ok ? 'dot dot-ok' : warn ? 'dot dot-warn' : 'dot dot-err';
  return <span className={cls} aria-hidden />;
}

function formatBytes(bytes: number | null): string {
  if (bytes === null) return '—';
  const gb = bytes / 1024 ** 3;
  return gb >= 1 ? `${gb.toFixed(1)} GB` : `${(bytes / 1024 ** 2).toFixed(0)} MB`;
}

export function CapabilityPanel() {
  const { bootPhase, report, workers, workerStatus } = useSystem();

  if (!report) {
    return (
      <section className="card">
        <h2>System check</h2>
        <p className="dim">Detecting browser capabilities…</p>
      </section>
    );
  }

  const rows: Array<{ label: string; ok: boolean; warn?: boolean; detail: string }> = [
    {
      label: 'Cross-origin isolation',
      ok: report.crossOriginIsolated,
      warn: !report.crossOriginIsolated,
      detail: report.crossOriginIsolated
        ? 'SharedArrayBuffer unlocked (multithreaded ffmpeg, lock-free audio)'
        : 'Fallback mode: single-thread ffmpeg, chunked audio',
    },
    {
      label: 'WebCodecs',
      ok: report.webCodecs.videoDecoder && report.webCodecs.videoEncoder,
      detail: `decode ${report.webCodecs.videoDecoder ? '✓' : '✗'} · encode ${report.webCodecs.videoEncoder ? '✓' : '✗'}`,
    },
    {
      label: 'Codecs',
      ok: report.codecs.h264Decode && report.codecs.h264Encode,
      detail: [
        `H.264 ${report.codecs.h264Decode ? '✓' : '✗'}`,
        `HEVC ${report.codecs.hevcDecode ? '✓' : '✗'}`,
        `VP9 ${report.codecs.vp9Decode ? '✓' : '✗'}`,
        `AV1 ${report.codecs.av1Decode ? '✓' : '✗'}`,
      ].join(' · '),
    },
    {
      label: 'Render tier',
      ok: report.renderTier === 'T1-webgpu',
      warn: report.renderTier === 'T2-webgl2',
      detail:
        report.renderTier === 'T1-webgpu'
          ? `WebGPU — ${report.webgpu.adapter ?? 'adapter ready'}`
          : report.renderTier === 'T2-webgl2'
            ? 'WebGL2 fallback compositor'
            : 'Basic 2D canvas (no realtime effects)',
    },
    {
      label: 'Local storage (OPFS)',
      ok: report.opfs && (workers.io?.opfsSyncAccess ?? false),
      detail: workers.io
        ? `sync access ${workers.io.opfsSyncAccess ? '✓' : '✗'} · ${formatBytes(report.storage.usageBytes)} used of ${formatBytes(report.storage.quotaBytes)}`
        : 'probing in worker…',
    },
    {
      label: 'Whisper (local transcription)',
      ok: workers.ml?.plannedWhisperBackend === 'webgpu',
      warn: workers.ml != null && workers.ml.plannedWhisperBackend !== 'webgpu',
      detail: workers.ml
        ? `backend: ${workers.ml.plannedWhisperBackend} · ${workers.ml.hardwareConcurrency} threads`
        : 'probing in worker…',
    },
    {
      label: 'Audio pipeline',
      ok: report.audioWorklet,
      detail: report.audioWorklet ? 'AudioWorklet available' : 'AudioWorklet missing',
    },
  ];

  return (
    <section className="card">
      <div className="card-title-row">
        <h2>System check</h2>
        <span className={`badge ${bootPhase === 'ready' ? 'badge-ok' : ''}`}>{bootPhase}</span>
      </div>

      <table className="cap-table">
        <tbody>
          {rows.map((row) => (
            <tr key={row.label}>
              <td>
                <Dot ok={row.ok} warn={row.warn} />
              </td>
              <td className="cap-label">{row.label}</td>
              <td className="dim">{row.detail}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <div className="worker-row">
        {WORKER_NAMES.map((name) => (
          <span key={name} className={`badge badge-worker badge-${workerStatus[name]}`}>
            {name}.worker · {workerStatus[name]}
          </span>
        ))}
      </div>
    </section>
  );
}
