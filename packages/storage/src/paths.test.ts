import { describe, expect, it } from 'vitest';
import { opfsPaths, splitPath } from './paths';

describe('opfsPaths', () => {
  it('builds the canonical layout from ARCHITECTURE.md §2.1', () => {
    expect(opfsPaths.projectManifest('prj_1')).toBe('projects/prj_1/project.json');
    expect(opfsPaths.opsLog('prj_1')).toBe('projects/prj_1/ops.log');
    expect(opfsPaths.original('prj_1', 'ast_1', 'mp4')).toBe(
      'projects/prj_1/media/ast_1/original.mp4',
    );
    expect(opfsPaths.proxy('prj_1', 'ast_1')).toBe('projects/prj_1/media/ast_1/proxy-720.mp4');
    expect(opfsPaths.analysis('prj_1', 'ast_1', 'transcript')).toBe(
      'projects/prj_1/analysis/ast_1/transcript.json',
    );
    expect(opfsPaths.thumb('prj_1', 'ast_1', 42)).toBe('projects/prj_1/media/ast_1/thumbs/42.webp');
  });

  it('sanitizes model ids for the cache dir', () => {
    expect(opfsPaths.modelCache('onnx/whisper-base')).toBe('cache/models/onnx__whisper-base');
  });

  it('splits paths into clean segments', () => {
    expect(splitPath('projects/prj_1/media')).toEqual(['projects', 'prj_1', 'media']);
    expect(splitPath('/leading//slashes/')).toEqual(['leading', 'slashes']);
  });
});
