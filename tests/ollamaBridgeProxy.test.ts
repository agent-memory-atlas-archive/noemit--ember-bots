import { describe, expect, test } from 'bun:test';
import * as http from 'node:http';
import {
  isAllowedBridgeClient,
  isAllowedOllamaRoute,
  OllamaBridgeProxy,
} from '../electron/ollamaBridgeProxy';

describe('OllamaBridgeProxy', () => {
  test('allows only loopback and container/VM bridge subnets, rejecting LAN and public IPs', () => {
    expect(isAllowedBridgeClient('127.0.0.1')).toBe(true);
    expect(isAllowedBridgeClient('::1')).toBe(true);
    expect(isAllowedBridgeClient('::ffff:192.168.64.2')).toBe(true);
    expect(isAllowedBridgeClient('192.168.65.4')).toBe(true);
    expect(isAllowedBridgeClient('192.168.127.2')).toBe(true);
    expect(isAllowedBridgeClient('172.17.0.2')).toBe(true);
    expect(isAllowedBridgeClient('10.88.0.2')).toBe(true);

    // Reject typical LAN and public addresses.
    expect(isAllowedBridgeClient('192.168.1.42')).toBe(false);
    expect(isAllowedBridgeClient('192.168.0.10')).toBe(false);
    expect(isAllowedBridgeClient('8.8.8.8')).toBe(false);
    expect(isAllowedBridgeClient(undefined)).toBe(false);
  });

  test('allows only Ollama read and inference routes, refusing destructive management endpoints', () => {
    expect(isAllowedOllamaRoute('GET', '/api/tags')).toBe(true);
    expect(isAllowedOllamaRoute('GET', '/v1/models')).toBe(true);
    expect(isAllowedOllamaRoute('POST', '/v1/chat/completions')).toBe(true);
    expect(isAllowedOllamaRoute('POST', '/api/chat')).toBe(true);

    expect(isAllowedOllamaRoute('DELETE', '/api/delete')).toBe(false);
    expect(isAllowedOllamaRoute('POST', '/api/pull')).toBe(false);
    expect(isAllowedOllamaRoute('POST', '/api/create')).toBe(false);
    expect(isAllowedOllamaRoute('GET', '/etc/passwd')).toBe(false);
  });

  test('forwards allowed requests to upstream loopback Ollama and blocks disallowed routes', async () => {
    const upstream = http.createServer((req, res) => {
      if (req.url === '/api/tags') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ models: [{ name: 'llama3.2:latest' }] }));
        return;
      }
      res.writeHead(404);
      res.end();
    });
    await new Promise<void>((resolve) => upstream.listen(0, '127.0.0.1', resolve));
    const upstreamAddr = upstream.address();
    const upstreamPort = typeof upstreamAddr === 'object' && upstreamAddr ? upstreamAddr.port : 0;

    const proxy = new OllamaBridgeProxy({
      listenHost: '127.0.0.1',
      listenPort: 0,
      upstreamHost: '127.0.0.1',
      upstreamPort,
    });

    try {
      const port = await proxy.ensureStarted();
      expect(port).not.toBeNull();

      const okRes = await fetch(`http://127.0.0.1:${port}/api/tags`);
      expect(okRes.status).toBe(200);
      const data = (await okRes.json()) as { models: Array<{ name: string }> };
      expect(data.models[0]?.name).toBe('llama3.2:latest');

      const blockedRes = await fetch(`http://127.0.0.1:${port}/api/pull`, { method: 'POST' });
      expect(blockedRes.status).toBe(403);
    } finally {
      await proxy.stop();
      await new Promise<void>((resolve) => upstream.close(() => resolve()));
    }
  });
});
