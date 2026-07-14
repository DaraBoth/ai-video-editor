import {
  frameToUs,
  newId,
  projectDurationUs,
  snapUsToFrame,
  DEFAULT_TRANSFORM,
  type Clip,
  type Project,
  type Track,
} from '@ave/core-timeline';
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { useProject } from '../../stores/project';
import { useTransport } from '../../stores/transport';

const TRACK_HEIGHT = 46;
const RULER_HEIGHT = 26;
const MIN_PX_PER_SEC = 8;
const MAX_PX_PER_SEC = 240;

type DragMode = 'move' | 'trim-start' | 'trim-end';

interface DragState {
  mode: DragMode;
  clipId: string;
  trackId: string;
  startClientX: number;
  startClientY: number;
  /** Live preview offsets (px) — committed as a command on pointer-up. */
  dxPx: number;
  dTrack: number;
}

function trackColor(kind: Track['kind']): string {
  switch (kind) {
    case 'video':
      return 'var(--ave-accent-strong)';
    case 'audio':
      return '#2f9e6e';
    case 'subtitle':
      return '#a06fd6';
    case 'overlay':
      return '#c2703d';
  }
}

function clipLabel(clip: Clip, project: Project): string {
  if (clip.kind === 'subtitle') return clip.text || '(caption)';
  if (clip.kind === 'overlay') return clip.compositionPath.split('/').pop() ?? 'overlay';
  return project.assets[clip.assetId]?.fileName ?? clip.assetId;
}

function tickIntervalS(pxPerSec: number): number {
  if (pxPerSec >= 120) return 1;
  if (pxPerSec >= 48) return 2;
  if (pxPerSec >= 20) return 5;
  return 10;
}

export function TimelinePanel() {
  const project = useProject((s) => s.project);
  const dispatch = useProject((s) => s.dispatch);
  const playheadUs = useTransport((s) => s.playheadUs);
  const playing = useTransport((s) => s.playing);
  const seek = useTransport((s) => s.seek);

  const [pxPerSec, setPxPerSec] = useState(60);
  const [selectedClipId, setSelectedClipId] = useState<string | null>(null);
  const [drag, setDrag] = useState<DragState | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  const pxPerUs = pxPerSec / 1_000_000;

  // Keep the playhead in view while playing.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || !playing) return;
    const x = playheadUs * pxPerUs;
    if (x < el.scrollLeft + 40 || x > el.scrollLeft + el.clientWidth - 80) {
      el.scrollLeft = Math.max(0, x - el.clientWidth / 3);
    }
  }, [playheadUs, playing, pxPerUs]);

  // Delete / ripple-delete the selected clip.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;
      if ((e.key === 'Delete' || e.key === 'Backspace') && selectedClipId) {
        e.preventDefault();
        void dispatch(e.shiftKey ? 'Ripple delete' : 'Delete clip', [
          { type: 'clip.delete', payload: { clipId: selectedClipId, ripple: e.shiftKey } },
        ]);
        setSelectedClipId(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selectedClipId, dispatch]);

  if (!project) return null;

  const fps = project.settings.fps;
  const durationUs = projectDurationUs(project);
  const contentWidth = Math.max(600, (durationUs + 10_000_000) * pxPerUs);
  const tracks = project.timeline.tracks;

  const clientXToUs = (clientX: number): number => {
    const el = scrollRef.current;
    if (!el) return 0;
    const rect = el.getBoundingClientRect();
    const us = (clientX - rect.left + el.scrollLeft) / pxPerUs;
    return Math.max(0, snapUsToFrame(Math.round(us), fps));
  };

  const onScrub = (e: ReactPointerEvent) => {
    e.preventDefault();
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    seek(clientXToUs(e.clientX));
  };

  const onScrubMove = (e: ReactPointerEvent) => {
    if (e.buttons !== 1) return;
    seek(clientXToUs(e.clientX));
  };

  const beginDrag = (e: ReactPointerEvent, clip: Clip, track: Track, mode: DragMode) => {
    if (track.locked) return;
    e.stopPropagation();
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    setSelectedClipId(clip.id);
    setDrag({
      mode,
      clipId: clip.id,
      trackId: track.id,
      startClientX: e.clientX,
      startClientY: e.clientY,
      dxPx: 0,
      dTrack: 0,
    });
  };

  const onDragMove = (e: ReactPointerEvent) => {
    if (!drag) return;
    setDrag({
      ...drag,
      dxPx: e.clientX - drag.startClientX,
      dTrack: drag.mode === 'move' ? Math.round((e.clientY - drag.startClientY) / TRACK_HEIGHT) : 0,
    });
  };

  const onDragEnd = () => {
    if (!drag) return;
    const { mode, clipId, trackId, dxPx, dTrack } = drag;
    setDrag(null);

    const track = tracks.find((t) => t.id === trackId);
    const clip = track?.clips.find((c) => c.id === clipId);
    if (!track || !clip) return;

    // Deltas can be negative — snap TARGET POSITIONS (always ≥ 0), never deltas.
    const rawDeltaUs = Math.round(dxPx / pxPerUs);
    if (rawDeltaUs === 0 && dTrack === 0) return;

    if (mode === 'move') {
      const fromIndex = tracks.findIndex((t) => t.id === trackId);
      const targetIndex = Math.min(tracks.length - 1, Math.max(0, fromIndex + dTrack));
      const target = tracks[targetIndex]!;
      const toTrackId = target.kind === track.kind && !target.locked ? target.id : trackId;
      const toTimelineInUs = snapUsToFrame(Math.max(0, clip.timelineInUs + rawDeltaUs), fps);
      if (toTrackId === trackId && toTimelineInUs === clip.timelineInUs) return;
      void dispatch('Move clip', [
        { type: 'clip.move', payload: { clipId, toTrackId, toTimelineInUs } },
      ]);
      return;
    }

    const minDurUs = frameToUs(1, fps);
    let deltaUs: number;
    if (mode === 'trim-start') {
      // New start edge: within [0 …] and leaving at least one frame of clip.
      const newStart = snapUsToFrame(
        Math.min(
          clip.timelineInUs + clip.durationUs - minDurUs,
          Math.max(0, clip.timelineInUs + rawDeltaUs),
        ),
        fps,
      );
      deltaUs = newStart - clip.timelineInUs;
    } else {
      // New end edge: at least one frame after the start.
      const newEnd = snapUsToFrame(
        Math.max(clip.timelineInUs + minDurUs, clip.timelineInUs + clip.durationUs + rawDeltaUs),
        fps,
      );
      deltaUs = newEnd - (clip.timelineInUs + clip.durationUs);
    }
    if (deltaUs === 0) return;

    void dispatch('Trim clip', [
      {
        type: 'clip.trim',
        payload: {
          clipId,
          edge: mode === 'trim-start' ? 'start' : 'end',
          deltaUs,
          ripple: false,
        },
      },
    ]);
  };

  const onSplit = () => {
    if (!selectedClipId) return;
    void dispatch('Split clip', [
      {
        type: 'clip.split',
        payload: {
          clipId: selectedClipId,
          atTimelineUs: snapUsToFrame(playheadUs, fps),
          newClipId: newId('clp'),
        },
      },
    ]);
  };

  const onAssetDrop = (e: React.DragEvent, track: Track) => {
    const assetId = e.dataTransfer.getData('application/x-ave-asset');
    if (!assetId) return;
    e.preventDefault();
    const asset = project.assets[assetId];
    if (!asset || track.kind === 'subtitle' || track.kind === 'overlay') return;

    const atUs = clientXToUs(e.clientX);
    const durUs = asset.media.durationUs > 0 ? asset.media.durationUs : 4_000_000;
    const clip: Clip = {
      id: newId('clp'),
      kind: 'media',
      assetId,
      timelineInUs: atUs,
      durationUs: durUs,
      sourceInUs: 0,
      speed: { num: 1, den: 1 },
      transform: DEFAULT_TRANSFORM,
      effects: [],
      audio: { gain: 1, fadeInUs: 0, fadeOutUs: 0, muted: false },
    };
    void dispatch(`Add ${asset.fileName}`, [
      { type: 'clip.insert', payload: { trackId: track.id, clip } },
    ]).then((ok) => {
      if (!ok) {
        // Collision at the drop point — append at the end of the track instead.
        const endUs = track.clips.reduce(
          (max, c) => Math.max(max, c.timelineInUs + c.durationUs),
          0,
        );
        useProject.getState().clearError();
        void dispatch(`Add ${asset.fileName}`, [
          {
            type: 'clip.insert',
            payload: { trackId: track.id, clip: { ...clip, timelineInUs: endUs } },
          },
        ]);
      }
    });
  };

  const tickS = tickIntervalS(pxPerSec);
  const tickCount = Math.ceil(contentWidth / (tickS * pxPerSec)) + 1;

  return (
    <div className="timeline">
      <div className="timeline-toolbar">
        <button
          className="btn btn-small"
          onClick={onSplit}
          disabled={!selectedClipId}
          title="Split at playhead"
        >
          ✂ Split
        </button>
        <button
          className="btn btn-small"
          disabled={!selectedClipId}
          onClick={() => {
            if (!selectedClipId) return;
            void dispatch('Ripple delete', [
              { type: 'clip.delete', payload: { clipId: selectedClipId, ripple: true } },
            ]);
            setSelectedClipId(null);
          }}
          title="Delete and close the gap (Shift+Del)"
        >
          ⌫ Ripple delete
        </button>
        <span className="timeline-spacer" />
        <button
          className="btn btn-small"
          onClick={() => setPxPerSec((z) => Math.max(MIN_PX_PER_SEC, z / 1.5))}
        >
          −
        </button>
        <span className="dim timeline-zoom">{Math.round(pxPerSec)} px/s</span>
        <button
          className="btn btn-small"
          onClick={() => setPxPerSec((z) => Math.min(MAX_PX_PER_SEC, z * 1.5))}
        >
          +
        </button>
      </div>

      <div className="timeline-body">
        <div className="timeline-headers" style={{ paddingTop: RULER_HEIGHT }}>
          {tracks.map((track) => (
            <div key={track.id} className="track-header" style={{ height: TRACK_HEIGHT }}>
              <span className="track-name" style={{ color: trackColor(track.kind) }}>
                {track.name}
              </span>
              <button
                className={`track-toggle${track.muted ? ' track-toggle-off' : ''}`}
                title={track.kind === 'video' ? 'Show/hide' : 'Mute/unmute'}
                onClick={() =>
                  void dispatch(track.muted ? 'Unmute track' : 'Mute track', [
                    {
                      type: 'track.patch',
                      payload: { trackId: track.id, patch: { muted: !track.muted } },
                    },
                  ])
                }
              >
                {track.kind === 'video' || track.kind === 'subtitle' ? '👁' : '🔊'}
              </button>
            </div>
          ))}
        </div>

        <div className="timeline-scroll" ref={scrollRef}>
          <div className="timeline-content" style={{ width: contentWidth }}>
            <div
              className="timeline-ruler"
              style={{ height: RULER_HEIGHT }}
              onPointerDown={onScrub}
              onPointerMove={onScrubMove}
            >
              {Array.from({ length: tickCount }, (_, i) => (
                <span key={i} className="ruler-tick" style={{ left: i * tickS * pxPerSec }}>
                  {i * tickS}s
                </span>
              ))}
            </div>

            {tracks.map((track) => (
              <div
                key={track.id}
                className="track-lane"
                style={{ height: TRACK_HEIGHT }}
                onDragOver={(e) => {
                  if (e.dataTransfer.types.includes('application/x-ave-asset')) e.preventDefault();
                }}
                onDrop={(e) => onAssetDrop(e, track)}
                onPointerDown={(e) => {
                  if (e.target === e.currentTarget) {
                    setSelectedClipId(null);
                    seek(clientXToUs(e.clientX));
                  }
                }}
              >
                {track.clips.map((clip) => {
                  const isDragging = drag?.clipId === clip.id;
                  const dx = isDragging && drag.mode === 'move' ? drag.dxPx : 0;
                  const trimStart = isDragging && drag.mode === 'trim-start' ? drag.dxPx : 0;
                  const trimEnd = isDragging && drag.mode === 'trim-end' ? drag.dxPx : 0;
                  const left = clip.timelineInUs * pxPerUs + dx + trimStart;
                  const width = Math.max(8, clip.durationUs * pxPerUs - trimStart + trimEnd);
                  return (
                    <div
                      key={clip.id}
                      className={`clip${selectedClipId === clip.id ? ' clip-selected' : ''}`}
                      style={{
                        left,
                        width,
                        background: `color-mix(in srgb, ${trackColor(track.kind)} 32%, var(--ave-surface-2))`,
                        borderColor: trackColor(track.kind),
                        transform:
                          isDragging && drag.mode === 'move' && drag.dTrack !== 0
                            ? `translateY(${drag.dTrack * TRACK_HEIGHT}px)`
                            : undefined,
                      }}
                      onPointerDown={(e) => beginDrag(e, clip, track, 'move')}
                      onPointerMove={onDragMove}
                      onPointerUp={onDragEnd}
                    >
                      <span
                        className="clip-handle clip-handle-l"
                        onPointerDown={(e) => beginDrag(e, clip, track, 'trim-start')}
                        onPointerMove={onDragMove}
                        onPointerUp={onDragEnd}
                      />
                      <span className="clip-label">{clipLabel(clip, project)}</span>
                      <span
                        className="clip-handle clip-handle-r"
                        onPointerDown={(e) => beginDrag(e, clip, track, 'trim-end')}
                        onPointerMove={onDragMove}
                        onPointerUp={onDragEnd}
                      />
                    </div>
                  );
                })}
              </div>
            ))}

            <div
              className="playhead"
              style={{
                left: playheadUs * pxPerUs,
                height: RULER_HEIGHT + tracks.length * TRACK_HEIGHT,
              }}
            />
          </div>
        </div>
      </div>
    </div>
  );
}

/** One frame in µs — kept for future nudge shortcuts. */
export function frameStepUs(project: Project): number {
  return frameToUs(1, project.settings.fps);
}
