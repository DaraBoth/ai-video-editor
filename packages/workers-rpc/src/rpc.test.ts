import { afterEach, describe, expect, it } from 'vitest';
import { expose, transfer, wrap, RpcRemoteError, type RpcEndpoint } from './index';

interface TestEvents extends Record<string, unknown> {
  progress: { pct: number };
}

const testApi = {
  add: (a: number, b: number) => a + b,
  addAsync: async (a: number, b: number) => a + b,
  boom: (): never => {
    throw new RangeError('kaboom');
  },
  byteLength: (payload: { buffer: ArrayBuffer }) => payload.buffer.byteLength,
  makeBuffer: (size: number) => {
    const buffer = new ArrayBuffer(size);
    return transfer({ buffer }, [buffer]);
  },
};

type TestApi = typeof testApi;

const cleanups: Array<() => void> = [];

afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()?.();
});

function setup() {
  const channel = new MessageChannel();
  const server = expose<TestApi, TestEvents>(testApi, channel.port1 as unknown as RpcEndpoint);
  const client = wrap<TestApi, TestEvents>(channel.port2 as unknown as RpcEndpoint);
  cleanups.push(() => {
    server.dispose();
    client.$close();
    channel.port1.close();
  });
  return { server, client };
}

describe('workers-rpc', () => {
  it('calls sync and async methods', async () => {
    const { client } = setup();
    expect(await client.add(2, 3)).toBe(5);
    expect(await client.addAsync(10, 20)).toBe(30);
  });

  it('propagates remote errors with name and message', async () => {
    const { client } = setup();
    const err = await client.boom().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(RpcRemoteError);
    expect((err as RpcRemoteError).message).toBe('kaboom');
    expect((err as RpcRemoteError).remoteName).toBe('RangeError');
  });

  it('rejects calls to unknown methods', async () => {
    const { client } = setup();
    const anyClient = client as unknown as { nope: () => Promise<void> };
    await expect(anyClient.nope()).rejects.toThrow(/RPC method not found/);
  });

  it('transfers argument buffers (source is detached)', async () => {
    const { client } = setup();
    const buffer = new ArrayBuffer(1024);
    const result = await client.byteLength(transfer({ buffer }, [buffer]));
    expect(result).toBe(1024);
    expect(buffer.byteLength).toBe(0); // detached => ownership moved, no copy
  });

  it('transfers return-value buffers', async () => {
    const { client } = setup();
    const result = await client.makeBuffer(2048);
    expect(result.buffer.byteLength).toBe(2048);
  });

  it('delivers events and honors unsubscribe', async () => {
    const { server, client } = setup();
    const received: number[] = [];
    const off = client.$on('progress', (p) => received.push(p.pct));

    server.emit('progress', { pct: 50 });
    await new Promise((r) => setTimeout(r, 20));
    expect(received).toEqual([50]);

    off();
    server.emit('progress', { pct: 99 });
    await new Promise((r) => setTimeout(r, 20));
    expect(received).toEqual([50]);
  });

  it('rejects pending calls on $close', async () => {
    const channel = new MessageChannel();
    // No server on port1: the call will stay pending until close.
    const client = wrap<TestApi>(channel.port2 as unknown as RpcEndpoint);
    const promise = client.add(1, 1);
    client.$close();
    channel.port1.close();
    await expect(promise).rejects.toThrow(/closed/);
  });
});
