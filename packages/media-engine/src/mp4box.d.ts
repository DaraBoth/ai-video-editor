/**
 * Minimal type surface for mp4box.js (no official types). Only what the
 * demuxer uses — extend as needs grow.
 */
declare module 'mp4box' {
  export interface MP4MediaTrack {
    id: number;
    codec: string;
    /** Track timescale (units per second). */
    timescale: number;
    /** Track duration in track timescale units. */
    duration: number;
    nb_samples: number;
    movie_duration: number;
    movie_timescale: number;
    language: string;
    video?: { width: number; height: number };
    audio?: { sample_rate: number; channel_count: number; sample_size: number };
    matrix?: ArrayLike<number>;
  }

  export interface MP4Info {
    /** Movie duration in `timescale` units. */
    duration: number;
    timescale: number;
    isFragmented: boolean;
    brands: string[];
    videoTracks: MP4MediaTrack[];
    audioTracks: MP4MediaTrack[];
  }

  export interface MP4SampleInfo {
    number: number;
    track_id: number;
    timescale: number;
    is_sync: boolean;
    /** Composition timestamp in track timescale units. */
    cts: number;
    dts: number;
    duration: number;
    /** Absolute byte offset of the sample in the file. */
    offset: number;
    size: number;
  }

  export type MP4ArrayBuffer = ArrayBuffer & { fileStart: number };

  export interface TrakBox {
    mdia: {
      minf: {
        stbl: {
          stsd: {
            entries: Array<
              Record<string, unknown> & {
                avcC?: BoxLike;
                hvcC?: BoxLike;
                vpcC?: BoxLike;
                av1C?: BoxLike;
              }
            >;
          };
        };
      };
    };
    tkhd?: { matrix?: ArrayLike<number> };
  }

  export interface BoxLike {
    write(stream: DataStreamLike): void;
  }

  export interface DataStreamLike {
    buffer: ArrayBuffer;
  }

  export interface MP4File {
    onReady?: (info: MP4Info) => void;
    onError?: (error: string) => void;
    /** Returns the next byte offset the parser wants (skips mdat bodies). */
    appendBuffer(buffer: MP4ArrayBuffer): number;
    flush(): void;
    stop(): void;
    getTrackById(id: number): TrakBox;
    getTrackSamplesInfo(trackId: number): MP4SampleInfo[];
  }

  export interface DataStreamConstructor {
    new (buffer?: ArrayBuffer, byteOffset?: number, endianness?: boolean): DataStreamLike;
    BIG_ENDIAN: boolean;
    LITTLE_ENDIAN: boolean;
  }

  const MP4Box: {
    createFile(): MP4File;
    DataStream: DataStreamConstructor;
  };

  export default MP4Box;
}
