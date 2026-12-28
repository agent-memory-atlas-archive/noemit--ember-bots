import { afterEach, describe, expect, test } from 'bun:test';
import { WebSocket as UndiciWebSocket } from 'undici';
import {
  decryptBytes,
  decryptJson,
  deriveGuestSessionKey,
  deriveJoinCodeMaterial,
  deriveJoinKey,
  encryptJson,
  generateNonce,
  type EncryptedEnvelope,
} from '../electron/shareCrypto';
import { SessionShareManager, type ShareEventListener, type SharePiClient } from '../electron/sessionShare';
import { startLocalShareRelay, type LocalShareRelay } from '../packages/share-relay/src/localDevServer';

const waitFor = async (predicate: () => boolean, timeoutMs = 4_000): Promise<void> => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error('Timed out waiting for condition');
};

const extractCookie = (response: Response): string => {
  const raw = response.headers.get('set-cookie') ?? '';
  return raw.split(';')[0] ?? '';
};

const parseShareUrl = (shareUrl: string): { origin: string; shareId: string; roomKey: string } => {
  const parsed = new URL(shareUrl);
  const match = /^\/s\/([^/]+)$/.exec(parsed.pathname);
  if (!match) throw new Error(`Unexpected share URL: ${shareUrl}`);
  const params = new URLSearchParams(parsed.hash.replace(/^#/, ''));
  const roomKey = params.get('k') ?? '';
  return { origin: parsed.origin, shareId: decodeURIComponent(match[1]!), roomKey };
};

describe('SessionShareManager end-to-end E2EE flow over local relay', () => {
  let relay: LocalShareRelay | null = null;
  let manager: SessionShareManager | null = null;

  afterEach(async () => {
    if (manager) {
      await manager.dispose();
      manager = null;
    }
    if (relay) {
      relay.stop();
      relay = null;
    }
  });

  test('full E2EE join, transcript read, chunked inline image, prompt limit, SSE hint, and teardown', async () => {
    relay = startLocalShareRelay();
    const listeners = new Set<ShareEventListener>();
    const policyWrites: Array<{ active: boolean; mode?: string }> = [];
    const submittedPrompts: Array<{ content: string; guest?: { name: string; shareId?: string } }> = [];

    // 620 KiB synthetic PNG-like payload to exercise multi-chunk WebSocket response streaming (> 512 KiB).
    const largeImageBytes = new Uint8Array(620 * 1024);
    for (let i = 0; i < largeImageBytes.length; i += 1) {
      largeImageBytes[i] = (i * 31) & 0xff;
    }

    const piClient: SharePiClient = {
      request: async (_endpointId, path, init) => {
        if (path === '/conversations/42/share-policy' && init?.method === 'PUT') {
          policyWrites.push(init.body as { active: boolean; mode?: string });
          return { ok: true, status: 200, data: { ok: true } };
        }
        if (path === '/conversations/42') {
          return {
            ok: true,
            status: 200,
            data: { id: 42, title: 'Design review', busy: false, compacting: false, cwd: '/secret/local/path' },
          };
        }
        if (path === '/approvals') {
          return { ok: true, status: 200, data: { approvals: [{ conversationId: '42', key: 'k1', tool: 'bash' }] } };
        }
        if (path === '/questions') {
          return { ok: true, status: 200, data: { questions: [] } };
        }
        if (path.startsWith('/conversations/42/entries')) {
          return {
            ok: true,
            status: 200,
            data: {
              entries: [
                { id: 1, kind: 'pi.user', model: [{ role: 'user', content: [{ type: 'text', text: 'Hi bot' }], timestamp: 1000 }] },
                { id: 2, kind: 'pi.assistant', model: [{ role: 'assistant', content: [{ type: 'text', text: 'Preview at http://localhost:3000' }], timestamp: 2000 }] },
              ],
              next: null,
              docs: { 'pi.live': {} },
            },
          };
        }
        if (path === '/conversations/42/submit' && init?.method === 'POST') {
          const body = init.body as { content: string; guest?: { name: string; shareId?: string } };
          submittedPrompts.push(body);
          return { ok: true, status: 201, data: { submissionId: 99, status: 'placed' } };
        }
        return { ok: false, status: 404, data: { error: 'Not found' } };
      },
      requestBinary: async (_endpointId, path) => {
        if (path === '/conversations/42/entries/2/images/0') {
          return { ok: true, status: 200, bytes: largeImageBytes, contentType: 'image/png' };
        }
        return { ok: false, status: 404, error: 'Missing image' };
      },
    };

    manager = new SessionShareManager({
      piClient,
      subscribeEvents: (listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      getRelayBaseUrl: () => relay!.url,
    });

    const created = await manager.create({
      endpointId: 'pi:local',
      sessionId: '42',
      title: 'Design review',
      mode: 'owner-approved',
      maxPrompts: 2,
      joinCode: 'EMBER7',
    });

    expect(policyWrites[0]).toMatchObject({ active: true, mode: 'owner-approved' });
    await waitFor(() => manager!.list()[0]?.relayStatus === 'connected');

    const { origin, shareId, roomKey } = parseShareUrl(created.url);
    expect(roomKey.length).toBeGreaterThan(20);
    const joinKey = await deriveJoinKey(roomKey, shareId);

    // 1. Wrong join code is rejected.
    const guestNonce = generateNonce();
    const badJoinEnv = await encryptJson({
      key: joinKey,
      shareId,
      guestId: 'join',
      dir: 'join-req',
      seq: 0,
      route: '/join',
      value: { guestName: 'Sam', joinCode: 'WRONG1', guestNonce },
    });
    const badRes = await fetch(`${origin}/s/${shareId}/join`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(badJoinEnv),
    });
    expect(badRes.status).toBe(403);

    // 2. Valid join code succeeds and issues HttpOnly cookie + encrypted handshake.
    const goodJoinEnv = await encryptJson({
      key: joinKey,
      shareId,
      guestId: 'join',
      dir: 'join-req',
      seq: 0,
      route: '/join',
      value: { guestName: 'Sam', joinCode: 'EMBER7', guestNonce },
    });
    const goodRes = await fetch(`${origin}/s/${shareId}/join`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(goodJoinEnv),
    });
    expect(goodRes.status).toBe(200);
    const cookie = extractCookie(goodRes);
    expect(cookie).toContain(`ember_share_${shareId}=`);

    const joinResEnvelope = (await goodRes.json()) as EncryptedEnvelope;
    const { value: joinData } = await decryptJson<{
      guestId: string;
      hostNonce: string;
      session: { title: string; needsOwnerApproval: boolean; cwd?: string };
    }>({
      key: joinKey,
      shareId,
      guestId: 'join',
      expectedDir: 'join-res',
      route: '/join',
      envelope: joinResEnvelope,
    });
    expect(joinData.session.title).toBe('Design review');
    expect(joinData.session.needsOwnerApproval).toBe(true);
    expect(joinData.session.cwd).toBeUndefined();

    const joinCodeMaterial = await deriveJoinCodeMaterial('EMBER7', shareId);
    const sessionKey = await deriveGuestSessionKey({
      roomKey,
      shareId,
      guestId: joinData.guestId,
      guestNonce,
      hostNonce: joinData.hostNonce,
      joinCodeMaterial,
    });

    // 3. Read encrypted transcript.
    const msgsRes = await fetch(`${origin}/s/${shareId}/api/messages?limit=50`, {
      headers: { Cookie: cookie },
    });
    expect(msgsRes.status).toBe(200);
    const msgsDec = await decryptJson<{ entries: Array<{ id: number }> }>({
      key: sessionKey,
      shareId,
      guestId: joinData.guestId,
      expectedDir: 'h2c',
      route: '/api/messages',
      envelope: (await msgsRes.json()) as EncryptedEnvelope,
    });
    expect(msgsDec.value.entries).toHaveLength(2);

    // 4. Download >512 KiB encrypted inline image (tests chunked relay framing end-to-end).
    const imgRes = await fetch(`${origin}/s/${shareId}/api/images/2/0`, {
      headers: { Cookie: cookie },
    });
    expect(imgRes.status).toBe(200);
    const imgBody = (await imgRes.json()) as { mime: string; envelope: EncryptedEnvelope };
    expect(imgBody.mime).toBe('image/png');
    const imgDec = await decryptBytes({
      key: sessionKey,
      shareId,
      guestId: joinData.guestId,
      expectedDir: 'h2c',
      route: '/api/images/2/0',
      envelope: imgBody.envelope,
    });
    expect(imgDec.plaintext.byteLength).toBe(largeImageBytes.byteLength);
    expect(imgDec.plaintext[12345]).toBe(largeImageBytes[12345]);

    // 5. Submit 2 prompts, then verify 3rd hits prompt limit (429).
    for (let seq = 1; seq <= 3; seq += 1) {
      const promptEnv = await encryptJson({
        key: sessionKey,
        shareId,
        guestId: joinData.guestId,
        dir: 'c2h',
        seq,
        route: '/api/messages',
        value: { text: `Prompt ${seq}` },
      });
      const submitRes = await fetch(`${origin}/s/${shareId}/api/messages`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify(promptEnv),
      });
      const dec = await decryptJson<{ ok?: boolean; code?: string }>({
        key: sessionKey,
        shareId,
        guestId: joinData.guestId,
        expectedDir: 'h2c',
        route: '/api/messages',
        envelope: (await submitRes.json()) as EncryptedEnvelope,
      });
      if (seq <= 2) {
        expect(submitRes.status).toBe(201);
        expect(dec.value.ok).toBe(true);
      } else {
        expect(submitRes.status).toBe(429);
        expect(dec.value.code).toBe('prompt_limit_reached');
      }
    }
    expect(submittedPrompts).toHaveLength(2);
    expect(submittedPrompts[0]?.guest).toEqual({ name: 'Sam', shareId });

    // 6. Replay of seq=1 is rejected with 401.
    const replayEnv = await encryptJson({
      key: sessionKey,
      shareId,
      guestId: joinData.guestId,
      dir: 'c2h',
      seq: 1,
      route: '/api/messages',
      value: { text: 'Replayed' },
    });
    const replayRes = await fetch(`${origin}/s/${shareId}/api/messages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify(replayEnv),
    });
    expect(replayRes.status).toBe(401);

    // 7. Stop share -> Kiln policy reset to active:false, guest requests return 410.
    await manager.stop(shareId);
    expect(policyWrites.at(-1)).toMatchObject({ active: false });

    const afterStopRes = await fetch(`${origin}/s/${shareId}/api/session`, {
      headers: { Cookie: cookie },
    });
    expect(afterStopRes.status).toBe(410);
  });

  test('guest transcript walks newest-first Kiln pages into one chronological list', async () => {
    relay = startLocalShareRelay();
    const listeners = new Set<ShareEventListener>();

    // 250 entries, served newest-first in pages of at most 100, the way Kiln's entries route pages.
    const TOTAL = 250;
    const entryOf = (id: number) => ({
      id,
      kind: 'pi.assistant',
      model: [{ role: 'assistant', content: [{ type: 'text', text: `entry ${id}` }], timestamp: id * 1000 }],
    });
    const pageFor = (oldestExclusive: number, limit: number) => {
      const newest = Math.min(oldestExclusive - 1, TOTAL);
      const count = Math.min(limit, newest);
      const entries = Array.from({ length: count }, (_, index) => entryOf(newest - index));
      const oldestServed = count > 0 ? newest - count + 1 : newest + 1;
      return { entries, next: oldestServed > 1 ? { after: oldestServed - 1 } : null };
    };

    const piClient: SharePiClient = {
      request: async (_endpointId, path, init) => {
        if (path === '/conversations/42/share-policy' && init?.method === 'PUT') {
          return { ok: true, status: 200, data: { ok: true } };
        }
        if (path === '/conversations/42') {
          return { ok: true, status: 200, data: { id: 42, title: 'Long chat', busy: false } };
        }
        if (path === '/approvals') return { ok: true, status: 200, data: { approvals: [] } };
        if (path === '/questions') return { ok: true, status: 200, data: { questions: [] } };
        if (path.startsWith('/conversations/42/entries')) {
          const query = new URLSearchParams(path.split('?')[1] ?? '');
          const limit = Number(query.get('limit') ?? '100');
          expect(limit).toBeLessThanOrEqual(100);
          const cursorRaw = query.get('cursor');
          // The cursor is the opaque `next` object handed back before; `after` is the oldest id
          // already served, so the next page continues strictly older than it.
          const after = cursorRaw ? (JSON.parse(cursorRaw) as { after: number }).after : TOTAL + 1;
          const page = pageFor(after + 1, limit);
          return { ok: true, status: 200, data: { ...page, docs: { 'pi.live': {} } } };
        }
        return { ok: false, status: 404, data: { error: 'Not found' } };
      },
      requestBinary: async () => ({ ok: false, status: 404, error: 'Missing image' }),
    };

    manager = new SessionShareManager({
      piClient,
      subscribeEvents: (listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      getRelayBaseUrl: () => relay!.url,
    });

    const created = await manager.create({ endpointId: 'pi:local', sessionId: '42', title: 'Long chat' });
    await waitFor(() => manager!.list()[0]?.relayStatus === 'connected');

    const { origin, shareId, roomKey } = parseShareUrl(created.url);
    const joinKey = await deriveJoinKey(roomKey, shareId);
    const guestNonce = generateNonce();
    const joinEnv = await encryptJson({
      key: joinKey,
      shareId,
      guestId: 'join',
      dir: 'join-req',
      seq: 0,
      route: '/join',
      value: { guestName: 'Sam', guestNonce },
    });
    const joinRes = await fetch(`${origin}/s/${shareId}/join`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(joinEnv),
    });
    expect(joinRes.status).toBe(200);
    const cookie = extractCookie(joinRes);
    const joinData = await decryptJson<{ guestId: string; hostNonce: string }>({
      key: joinKey,
      shareId,
      guestId: 'join',
      expectedDir: 'join-res',
      route: '/join',
      envelope: (await joinRes.json()) as EncryptedEnvelope,
    });
    const sessionKey = await deriveGuestSessionKey({
      roomKey,
      shareId,
      guestId: joinData.value.guestId,
      guestNonce,
      hostNonce: joinData.value.hostNonce,
    });

    const readEntries = async (limit: number) => {
      const res = await fetch(`${origin}/s/${shareId}/api/messages?limit=${limit}`, {
        headers: { Cookie: cookie },
      });
      expect(res.status).toBe(200);
      const dec = await decryptJson<{ entries: Array<{ id: number }> }>({
        key: sessionKey,
        shareId,
        guestId: joinData.value.guestId,
        expectedDir: 'h2c',
        route: '/api/messages',
        envelope: (await res.json()) as EncryptedEnvelope,
      });
      return dec.value.entries;
    };

    // A limit past one Kiln page still resolves, oldest first, reaching back across three pages.
    const full = await readEntries(1000);
    expect(full).toHaveLength(TOTAL);
    expect(full[0]?.id).toBe(1);
    expect(full[TOTAL - 1]?.id).toBe(TOTAL);

    // A smaller window keeps the newest entries, still chronological.
    const tail = await readEntries(150);
    expect(tail).toHaveLength(150);
    expect(tail[0]?.id).toBe(TOTAL - 149);
    expect(tail[149]?.id).toBe(TOTAL);
  });
});


type RawHost = { close: () => void };

/** Raw host attachment answering every relayed guest request with an empty 200. */
const connectRawHost = async (port: number, shareId: string): Promise<RawHost> => {
  const ws = new UndiciWebSocket(`ws://127.0.0.1:${port}/host/${shareId}`, {
    headers: { authorization: `Bearer ${'h'.repeat(40)}` },
  }) as unknown as {
    onopen: (() => void) | null;
    onerror: ((e: unknown) => void) | null;
    onmessage: ((e: { data: unknown }) => void) | null;
    send: (data: string) => void;
    close: () => void;
  };
  await new Promise<void>((resolve, reject) => {
    ws.onopen = () => resolve();
    ws.onerror = (e) => reject(e instanceof Error ? e : new Error('host socket failed'));
  });
  ws.onmessage = (event) => {
    if (typeof event.data !== 'string') return;
    let frame: { type?: string; reqId?: string };
    try {
      frame = JSON.parse(event.data) as { type?: string; reqId?: string };
    } catch {
      return;
    }
    if (frame.type === 'req' && frame.reqId) {
      ws.send(JSON.stringify({ type: 'res_head', reqId: frame.reqId, status: 200, contentType: 'application/json' }));
      ws.send(JSON.stringify({ type: 'res_end', reqId: frame.reqId }));
    }
  };
  return { close: () => ws.close() };
};

describe('share relay hardening', () => {
  let relay: LocalShareRelay | null = null;
  const hosts: RawHost[] = [];

  afterEach(() => {
    for (const host of hosts.splice(0)) host.close();
    if (relay) {
      relay.stop();
      relay = null;
    }
  });

  const shareId = () => `abuse${crypto.randomUUID().replace(/-/g, '')}`.slice(0, 24);

  test('refuses oversized guest bodies, including streamed ones that hide their length', async () => {
    relay = startLocalShareRelay();
    const id = shareId();
    hosts.push(await connectRawHost(relay.port, id));
    const api = `${relay.url}/s/${id}/api/messages`;

    // An honest Content-Length over the cap is refused before the body is read.
    const big = await fetch(api, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: 'x'.repeat(200 * 1024),
    });
    expect(big.status).toBe(413);

    // A streamed body with no Content-Length is counted while it arrives and still refused.
    const chunks = 40;
    const stream = new ReadableStream<Uint8Array>({
      start: (controller) => {
        for (let i = 0; i < chunks; i += 1) controller.enqueue(new Uint8Array(4 * 1024));
        controller.close();
      },
    });
    const streamed = await fetch(api, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: stream,
      // @ts-expect-error undici streaming upload requirement
      duplex: 'half',
    });
    expect(streamed.status).toBe(413);

    // A small body still reaches the host and answers normally.
    const fine = await fetch(api, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    });
    expect(fine.status).toBe(200);
  });

  test('rate limits guest requests per source network without affecting others', async () => {
    relay = startLocalShareRelay();
    const id = shareId();
    hosts.push(await connectRawHost(relay.port, id));
    const api = `${relay.url}/s/${id}/api/messages`;
    const post = (ip: string) =>
      fetch(api, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'cf-connecting-ip': ip },
        body: '{}',
      });

    // One abusive source firing well past the bucket capacity starts seeing 429s.
    const statuses: number[] = [];
    for (let batch = 0; batch < 7; batch += 1) {
      const responses = await Promise.all(Array.from({ length: 25 }, () => post('203.0.113.7')));
      statuses.push(...responses.map((r) => r.status));
    }
    expect(statuses.filter((code) => code === 200).length).toBeGreaterThan(50);
    expect(statuses.filter((code) => code === 429).length).toBeGreaterThan(10);

    // Another network is unaffected.
    const other = await post('198.51.100.9');
    expect(other.status).toBe(200);
  });

  test('caps concurrent viewer streams per source network', async () => {
    relay = startLocalShareRelay();
    const id = shareId();
    hosts.push(await connectRawHost(relay.port, id));
    const events = `${relay.url}/s/${id}/api/events`;
    const open = (ip: string) => fetch(events, { headers: { 'cf-connecting-ip': ip } });

    const held: Response[] = [];
    try {
      for (let i = 0; i < 4; i += 1) {
        const res = await open('203.0.113.7');
        expect(res.status).toBe(200);
        held.push(res);
      }
      const fifth = await open('203.0.113.7');
      expect(fifth.status).toBe(429);
      const otherNetwork = await open('198.51.100.9');
      expect(otherNetwork.status).toBe(200);
      held.push(otherNetwork);
    } finally {
      await Promise.all(held.map((res) => res.body?.cancel().catch(() => undefined)));
    }
  });
});
