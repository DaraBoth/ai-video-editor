/**
 * Prefixed, sortable IDs (ULID-style: 48-bit timestamp + 80 bits of randomness,
 * Crockford base32). The factory takes injectable clock/rng so tests and the
 * deterministic reducer can create reproducible IDs — the reducer itself NEVER
 * calls the default factory (ARCHITECTURE.md §3.1: no clocks in the reducer;
 * IDs are assigned at command creation time).
 */

export const ID_PREFIXES = [
  'prj', // project
  'ast', // asset
  'trk', // track
  'clp', // clip
  'fx', // effect
  'cmd', // command
  'sug', // suggestion
  'msg', // chat message
  'job', // background job
] as const;

export type IdPrefix = (typeof ID_PREFIXES)[number];

const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

function encodeBase32(value: bigint, length: number): string {
  let out = '';
  let v = value;
  for (let i = 0; i < length; i += 1) {
    out = CROCKFORD[Number(v & 31n)] + out;
    v >>= 5n;
  }
  return out;
}

export interface IdFactoryOptions {
  now?: () => number;
  /** Returns a float in [0, 1). */
  random?: () => number;
}

export function createIdFactory(options: IdFactoryOptions = {}) {
  const now = options.now ?? Date.now;
  const random = options.random ?? Math.random;

  return function newId(prefix: IdPrefix): string {
    const time = encodeBase32(BigInt(Math.max(0, now())), 10); // 48 bits
    let rand = 0n;
    for (let i = 0; i < 5; i += 1) {
      rand = (rand << 16n) | BigInt(Math.floor(random() * 0x10000)); // 80 bits
    }
    return `${prefix}_${time}${encodeBase32(rand, 16)}`;
  };
}

/** Default factory for interactive use (command creation, imports). */
export const newId = createIdFactory();

export function idPrefix(id: string): IdPrefix | null {
  const sep = id.indexOf('_');
  if (sep === -1) return null;
  const prefix = id.slice(0, sep);
  return (ID_PREFIXES as readonly string[]).includes(prefix) ? (prefix as IdPrefix) : null;
}
