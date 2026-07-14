import { formatTimecode, type Asset } from '@ave/core-timeline';
import { readFileBlob } from '@ave/storage';
import { useEffect, useRef, useState, type DragEvent } from 'react';
import { useJobs } from '../../stores/jobs';
import { useProject } from '../../stores/project';
import { importFiles } from './importFiles';

function AssetThumb({ asset }: { asset: Asset }) {
  const [url, setUrl] = useState<string | null>(null);

  useEffect(() => {
    let objectUrl: string | null = null;
    let cancelled = false;
    const posterPath = asset.opfs.poster;
    if (posterPath) {
      void readFileBlob(posterPath).then((blob) => {
        if (blob && !cancelled) {
          objectUrl = URL.createObjectURL(blob);
          setUrl(objectUrl);
        }
      });
    }
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [asset.opfs.poster]);

  if (!url) {
    return <div className="asset-thumb asset-thumb-empty">{asset.kind}</div>;
  }
  return <img className="asset-thumb" src={url} alt="" draggable={false} />;
}

function AssetCard({ asset }: { asset: Asset }) {
  const video = asset.media.video;
  const meta: string[] = [];
  if (asset.media.durationUs > 0) {
    meta.push(formatTimecode(asset.media.durationUs, { withMillis: false }));
  }
  if (video && video.codec !== 'image') {
    meta.push(`${video.width}×${video.height}`);
    meta.push(video.codec.split('.')[0] ?? video.codec);
  }
  if (video && video.codec === 'image') meta.push(`${video.width}×${video.height}`);

  return (
    <div
      className="asset-card"
      draggable
      onDragStart={(e) => {
        e.dataTransfer.setData('application/x-ave-asset', asset.id);
        e.dataTransfer.effectAllowed = 'copy';
      }}
      title={`${asset.fileName}\nDrag to the timeline to add`}
    >
      <AssetThumb asset={asset} />
      <div className="asset-meta">
        <span className="asset-name">{asset.fileName}</span>
        <span className="dim asset-details">{meta.join(' · ')}</span>
      </div>
    </div>
  );
}

export function MediaPanel() {
  const project = useProject((s) => s.project);
  const jobs = useJobs((s) => s.jobs);
  const dismiss = useJobs((s) => s.dismiss);
  const [dragOver, setDragOver] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  if (!project) return null;

  const assets = Object.values(project.assets);
  const activeJobs = Object.values(jobs);

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDragOver(false);
    const files = [...e.dataTransfer.files];
    if (files.length > 0) void importFiles(files);
  };

  return (
    <div className="media-panel">
      <div
        className={`dropzone${dragOver ? ' dropzone-active' : ''}`}
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={onDrop}
        onClick={() => inputRef.current?.click()}
        role="button"
        tabIndex={0}
      >
        <strong>Drop videos here</strong>
        <span className="dim">MP4 / MOV / M4A / images — or click to browse</span>
        <input
          ref={inputRef}
          type="file"
          multiple
          accept="video/mp4,video/quicktime,audio/mp4,image/*"
          hidden
          onChange={(e) => {
            const files = e.target.files;
            if (files && files.length > 0) void importFiles([...files]);
            e.target.value = '';
          }}
        />
      </div>

      {activeJobs.map((job) => (
        <div key={job.jobId} className={`job-row${job.phase === 'error' ? ' job-error' : ''}`}>
          <div className="job-info">
            <span className="asset-name">{job.fileName}</span>
            <span className="dim">
              {job.phase === 'error' ? (job.message ?? 'import failed') : job.phase}
            </span>
          </div>
          {job.phase === 'error' ? (
            <button className="btn btn-small" onClick={() => dismiss(job.jobId)}>
              ✕
            </button>
          ) : (
            <div className="progress">
              <div className="progress-bar" style={{ width: `${job.pct}%` }} />
            </div>
          )}
        </div>
      ))}

      <div className="asset-list">
        {assets.length === 0 && activeJobs.length === 0 && (
          <p className="dim media-empty">No media yet — drop a video to start editing.</p>
        )}
        {assets.map((asset) => (
          <AssetCard key={asset.id} asset={asset} />
        ))}
      </div>
    </div>
  );
}
