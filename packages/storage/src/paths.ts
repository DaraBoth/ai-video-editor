/**
 * Canonical OPFS layout (ARCHITECTURE.md §2.1). Single source of truth for
 * every path — no string literals for OPFS paths anywhere else in the codebase.
 */

export const OPFS_ROOT_DIRS = {
  projects: 'projects',
  cache: 'cache',
} as const;

export const opfsPaths = {
  projectDir: (projectId: string) => `projects/${projectId}`,
  projectManifest: (projectId: string) => `projects/${projectId}/project.json`,
  opsLog: (projectId: string) => `projects/${projectId}/ops.log`,

  mediaDir: (projectId: string, assetId: string) => `projects/${projectId}/media/${assetId}`,
  original: (projectId: string, assetId: string, ext: string) =>
    `projects/${projectId}/media/${assetId}/original.${ext}`,
  proxy: (projectId: string, assetId: string) =>
    `projects/${projectId}/media/${assetId}/proxy-720.mp4`,
  audioPcm: (projectId: string, assetId: string) =>
    `projects/${projectId}/media/${assetId}/audio-16k.pcm`,
  waveform: (projectId: string, assetId: string) =>
    `projects/${projectId}/media/${assetId}/waveform.bin`,
  sampleIndex: (projectId: string, assetId: string) =>
    `projects/${projectId}/media/${assetId}/index.json`,
  thumbsDir: (projectId: string, assetId: string) =>
    `projects/${projectId}/media/${assetId}/thumbs`,
  thumb: (projectId: string, assetId: string, second: number) =>
    `projects/${projectId}/media/${assetId}/thumbs/${second}.webp`,

  analysisDir: (projectId: string, assetId: string) => `projects/${projectId}/analysis/${assetId}`,
  analysis: (
    projectId: string,
    assetId: string,
    kind: 'transcript' | 'silence' | 'scenes' | 'motion',
  ) => `projects/${projectId}/analysis/${assetId}/${kind}.json`,

  exportsDir: (projectId: string) => `projects/${projectId}/exports`,
  exportFile: (projectId: string, name: string) => `projects/${projectId}/exports/${name}.mp4`,

  compositionsDir: (projectId: string) => `projects/${projectId}/compositions`,
  composition: (projectId: string, name: string) =>
    `projects/${projectId}/compositions/${name}.html`,

  cacheDir: () => 'cache',
  modelCache: (modelId: string) => `cache/models/${modelId.replaceAll('/', '__')}`,
} as const;

export function splitPath(path: string): string[] {
  return path.split('/').filter((segment) => segment.length > 0);
}
