/**
 * @ave/workers-rpc — typed RPC over postMessage for Workers and MessagePorts.
 *
 * Design goals:
 *  - Zero dependencies; structural `RpcEndpoint` works for Worker, MessagePort,
 *    and DedicatedWorkerGlobalScope alike.
 *  - Explicit transferable support via `transfer()` so VideoFrames / ArrayBuffers
 *    move with zero copies and single ownership (leak risk #2 in ARCHITECTURE.md §5).
 *  - Errors propagate with name/message/stack.
 *  - One-way events from the exposed side via `emit` / `$on` for progress reporting.
 */

export interface RpcEndpoint {
  postMessage(message: unknown, transfer?: Transferable[]): void;
  addEventListener(type: 'message', listener: (event: MessageEvent) => void): void;
  removeEventListener(type: 'message', listener: (event: MessageEvent) => void): void;
  /** MessagePort requires start() when using addEventListener. */
  start?(): void;
  close?(): void;
  terminate?(): void;
}

interface SerializedError {
  name: string;
  message: string;
  stack?: string;
}

interface RequestMessage {
  __rpc: 'req';
  id: number;
  method: string;
  args: unknown[];
}

interface ResponseMessage {
  __rpc: 'res';
  id: number;
  ok: boolean;
  value?: unknown;
  error?: SerializedError;
}

interface EventMessage {
  __rpc: 'evt';
  event: string;
  payload: unknown;
}

type RpcMessage = RequestMessage | ResponseMessage | EventMessage;

function isRpcMessage(data: unknown): data is RpcMessage {
  return typeof data === 'object' && data !== null && '__rpc' in data;
}

/** Sender-side registry of transferables attached to a value via transfer(). */
const transferCache = new WeakMap<object, Transferable[]>();

/**
 * Mark a value so its transferables are MOVED (not copied) across the boundary.
 * Works on arguments (wrap side) and return values (expose side).
 *
 *   return transfer({ frame }, [frame]);
 */
export function transfer<T extends object>(value: T, transferables: Transferable[]): T {
  transferCache.set(value, transferables);
  return value;
}

function collectTransfers(values: unknown[]): Transferable[] {
  const out: Transferable[] = [];
  for (const v of values) {
    if (typeof v === 'object' && v !== null) {
      const t = transferCache.get(v);
      if (t) out.push(...t);
    }
  }
  return out;
}

function serializeError(err: unknown): SerializedError {
  if (err instanceof Error) {
    return { name: err.name, message: err.message, stack: err.stack };
  }
  return { name: 'Error', message: String(err) };
}

export class RpcRemoteError extends Error {
  readonly remoteName: string;
  readonly remoteStack?: string;

  constructor(serialized: SerializedError) {
    super(serialized.message);
    this.name = 'RpcRemoteError';
    this.remoteName = serialized.name;
    this.remoteStack = serialized.stack;
  }
}

/** Any object whose methods (sync or async) become remotely callable. */
export type RpcApi = Record<string, (...args: never[]) => unknown>;

export interface ExposedHandle<E extends Record<string, unknown>> {
  /** Push a one-way event to the wrapped side. */
  emit<K extends keyof E & string>(event: K, payload: E[K], transferables?: Transferable[]): void;
  /** Stop listening. Does not close the underlying endpoint. */
  dispose(): void;
}

/**
 * Serve `api` on an endpoint. Call inside a worker as:
 *   expose(api, self as unknown as RpcEndpoint)
 */
export function expose<T extends RpcApi, E extends Record<string, unknown> = Record<string, never>>(
  api: T,
  endpoint: RpcEndpoint,
): ExposedHandle<E> {
  const onMessage = (event: MessageEvent): void => {
    const data: unknown = event.data;
    if (!isRpcMessage(data) || data.__rpc !== 'req') return;
    const { id, method, args } = data;

    void (async () => {
      let response: ResponseMessage;
      let transferables: Transferable[] = [];
      try {
        const fn = api[method];
        if (typeof fn !== 'function') {
          throw new Error(`RPC method not found: ${method}`);
        }
        const value: unknown = await fn.apply(api, args as never[]);
        if (typeof value === 'object' && value !== null) {
          transferables = transferCache.get(value) ?? [];
        }
        response = { __rpc: 'res', id, ok: true, value };
      } catch (err) {
        response = { __rpc: 'res', id, ok: false, error: serializeError(err) };
      }
      endpoint.postMessage(response, transferables);
    })();
  };

  endpoint.addEventListener('message', onMessage);
  endpoint.start?.();

  return {
    emit(event, payload, transferables = []) {
      const msg: EventMessage = { __rpc: 'evt', event, payload };
      endpoint.postMessage(msg, transferables);
    },
    dispose() {
      endpoint.removeEventListener('message', onMessage);
    },
  };
}

export type RemoteApi<T> = {
  [K in keyof T]: T[K] extends (...args: infer A) => infer R
    ? (...args: A) => Promise<Awaited<R>>
    : never;
};

export type Remote<T, E extends Record<string, unknown> = Record<string, never>> = RemoteApi<T> & {
  /** Subscribe to events pushed by the exposed side. Returns an unsubscribe fn. */
  $on<K extends keyof E & string>(event: K, callback: (payload: E[K]) => void): () => void;
  /** Reject all pending calls, detach listeners, and close/terminate the endpoint. */
  $close(): void;
};

/**
 * Create a typed proxy for a remote api served by `expose` on the other side.
 *   const io = wrap<IoWorkerApi, IoWorkerEvents>(new Worker(...))
 */
export function wrap<T extends object, E extends Record<string, unknown> = Record<string, never>>(
  endpoint: RpcEndpoint,
): Remote<T, E> {
  let nextId = 1;
  const pending = new Map<
    number,
    { resolve: (value: unknown) => void; reject: (err: Error) => void }
  >();
  const listeners = new Map<string, Set<(payload: unknown) => void>>();
  let closed = false;

  const onMessage = (event: MessageEvent): void => {
    const data: unknown = event.data;
    if (!isRpcMessage(data)) return;
    if (data.__rpc === 'res') {
      const entry = pending.get(data.id);
      if (!entry) return;
      pending.delete(data.id);
      if (data.ok) entry.resolve(data.value);
      else entry.reject(new RpcRemoteError(data.error ?? { name: 'Error', message: 'unknown' }));
    } else if (data.__rpc === 'evt') {
      const set = listeners.get(data.event);
      if (set) for (const cb of set) cb(data.payload);
    }
  };

  endpoint.addEventListener('message', onMessage);
  endpoint.start?.();

  const call = (method: string, args: unknown[]): Promise<unknown> => {
    if (closed) return Promise.reject(new Error('RPC endpoint is closed'));
    const id = nextId++;
    const msg: RequestMessage = { __rpc: 'req', id, method, args };
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      try {
        endpoint.postMessage(msg, collectTransfers(args));
      } catch (err) {
        pending.delete(id);
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
  };

  const $on = (event: string, callback: (payload: unknown) => void): (() => void) => {
    let set = listeners.get(event);
    if (!set) {
      set = new Set();
      listeners.set(event, set);
    }
    set.add(callback);
    return () => {
      set.delete(callback);
    };
  };

  const $close = (): void => {
    if (closed) return;
    closed = true;
    endpoint.removeEventListener('message', onMessage);
    for (const { reject } of pending.values()) {
      reject(new Error('RPC endpoint closed'));
    }
    pending.clear();
    listeners.clear();
    endpoint.close?.();
    endpoint.terminate?.();
  };

  return new Proxy(Object.create(null) as Remote<T, E>, {
    get(_target, prop) {
      if (prop === '$on') return $on;
      if (prop === '$close') return $close;
      // Prevent the proxy from being treated as a thenable when awaited.
      if (prop === 'then' || typeof prop === 'symbol') return undefined;
      return (...args: unknown[]) => call(prop, args);
    },
  });
}
