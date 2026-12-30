import * as http from 'node:http';
import type { PiEndpoint } from './transport';

export const OLLAMA_BRIDGE_PORT = 57822;
const DEFAULT_UPSTREAM_HOST = '127.0.0.1';
const DEFAULT_UPSTREAM_PORT = 11434;

const normalizeRemoteIp = (raw: string | undefined): string => {
  if (!raw) return '';
  const trimmed = raw.trim().toLowerCase();
  return trimmed.startsWith('::ffff:') ? trimmed.slice(7) : trimmed;
};

/**
 * Only accept connections from loopback or local container/VM bridge subnets
 * (Apple Virtualization 192.168.64/65, Podman gvproxy 192.168.127, Docker/WSL2 172.16-31, 10/8).
 * Deliberately rejects typical LAN subnets like 192.168.0.x / 192.168.1.x and public IPs.
 */
export const isAllowedBridgeClient = (remoteAddress: string | undefined): boolean => {
  const ip = normalizeRemoteIp(remoteAddress);
  if (!ip) return false;
  if (ip === '127.0.0.1' || ip === '::1') return true;
  if (ip.startsWith('fe80:') || ip.startsWith('fc') || ip.startsWith('fd')) return true;

  const parts = ip.split('.').map((part) => Number(part));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return false;
  }
  const [a, b] = parts as [number, number, number, number];
  if (a === 127) return true;
  if (a === 10) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) {
    const c = parts[2]!;
    return c === 64 || c === 65 || c === 127;
  }
  return false;
};

const ALLOWED_GET_PATHS = new Set(['/api/tags', '/api/version', '/api/ps', '/v1/models']);
const ALLOWED_POST_PATHS = new Set([
  '/v1/chat/completions',
  '/v1/completions',
  '/v1/embeddings',
  '/api/chat',
  '/api/generate',
  '/api/show',
  '/api/embed',
  '/api/embeddings',
]);

/** Only allow Ollama read and inference routes; refuse pull, delete, create, push, or arbitrary paths. */
export const isAllowedOllamaRoute = (method: string | undefined, urlPath: string | undefined): boolean => {
  if (!method || !urlPath) return false;
  const pathname = urlPath.split('?')[0] ?? '';
  const upper = method.toUpperCase();
  if (upper === 'GET') return ALLOWED_GET_PATHS.has(pathname);
  if (upper === 'POST') return ALLOWED_POST_PATHS.has(pathname);
  return false;
};

export type OllamaBridgeProxyOptions = {
  listenHost?: string;
  listenPort?: number;
  upstreamHost?: string;
  upstreamPort?: number;
};

/**
 * Lightweight, streaming HTTP bridge from container VM networks to the host's loopback-only
 * Ollama daemon (`127.0.0.1:11434`), so containers can use local Ollama models without exposing
 * Ollama to the user's LAN.
 */
export class OllamaBridgeProxy {
  private readonly listenHost: string;
  private readonly listenPort: number;
  private readonly upstreamHost: string;
  private readonly upstreamPort: number;
  private server: http.Server | null = null;
  private startPromise: Promise<number | null> | null = null;

  constructor(options: OllamaBridgeProxyOptions = {}) {
    this.listenHost = options.listenHost ?? '0.0.0.0';
    this.listenPort = options.listenPort ?? OLLAMA_BRIDGE_PORT;
    this.upstreamHost = options.upstreamHost ?? DEFAULT_UPSTREAM_HOST;
    this.upstreamPort = options.upstreamPort ?? DEFAULT_UPSTREAM_PORT;
  }

  boundPort(): number | null {
    const addr = this.server?.address();
    return addr && typeof addr === 'object' ? addr.port : null;
  }

  sync(endpoints: readonly PiEndpoint[]): void {
    const needed = endpoints.some((ep) => ep.container?.passthrough?.ollama === true);
    if (needed) {
      void this.ensureStarted();
    } else {
      void this.stop();
    }
  }

  async ensureStarted(): Promise<number | null> {
    if (this.server?.listening) return this.boundPort();
    if (this.startPromise) return this.startPromise;

    this.startPromise = new Promise<number | null>((resolve) => {
      const srv = http.createServer((req, res) => {
        if (!isAllowedBridgeClient(req.socket.remoteAddress)) {
          res.writeHead(403, { 'Content-Type': 'text/plain' });
          res.end('Forbidden');
          return;
        }
        if (!isAllowedOllamaRoute(req.method, req.url)) {
          res.writeHead(403, { 'Content-Type': 'text/plain' });
          res.end('Route not allowed');
          return;
        }

        const upstream = http.request(
          {
            hostname: this.upstreamHost,
            port: this.upstreamPort,
            path: req.url,
            method: req.method,
            headers: {
              ...req.headers,
              host: `${this.upstreamHost}:${this.upstreamPort}`,
            },
          },
          (upRes) => {
            res.writeHead(upRes.statusCode ?? 502, upRes.headers);
            upRes.pipe(res);
          }
        );

        upstream.on('error', () => {
          if (!res.headersSent) {
            res.writeHead(502, { 'Content-Type': 'text/plain' });
          }
          res.end('Ollama is not answering on this computer.');
        });

        res.on('close', () => {
          if (!res.writableEnded && !upstream.destroyed) upstream.destroy();
        });

        req.pipe(upstream);
      });

      srv.on('error', () => {
        this.server = null;
        this.startPromise = null;
        resolve(null);
      });

      srv.listen(this.listenPort, this.listenHost, () => {
        this.server = srv;
        this.startPromise = null;
        resolve(this.boundPort());
      });
    });

    return this.startPromise;
  }

  async stop(): Promise<void> {
    this.startPromise = null;
    const srv = this.server;
    this.server = null;
    if (!srv) return;
    await new Promise<void>((resolve) => {
      try {
        srv.close(() => resolve());
      } catch {
        resolve();
      }
    });
  }
}
