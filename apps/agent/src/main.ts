import { chmodSync, existsSync, unlinkSync } from 'node:fs';
import { createAgentServer } from './server.js';

const socketPath = process.env.JARVIS_AGENT_SOCKET || '/run/jarvis-agent/agent.sock';

/**
 * Connection limits (ADR-0010 review, M2). Node semantics: requestTimeout / headersTimeout only cover
 * RECEIVING the request (the parser stops tracking it once the body is complete), so an action that
 * runs up to 65 s and then answers is not cut; server.spec.ts asserts it. keepAliveTimeout closes idle
 * sockets quickly; maxConnections bounds open sockets from the (single) api client.
 */
const AGENT_HTTP_LIMITS = {
  headersTimeout: 5_000,
  requestTimeout: 10_000,
  keepAliveTimeout: 1_000,
  maxConnections: 16,
} as const;

if (existsSync(socketPath)) {
  unlinkSync(socketPath);
}

const server = createAgentServer({
  http: {
    headersTimeout: AGENT_HTTP_LIMITS.headersTimeout,
    requestTimeout: AGENT_HTTP_LIMITS.requestTimeout,
    keepAliveTimeout: AGENT_HTTP_LIMITS.keepAliveTimeout,
  },
});
server.maxConnections = AGENT_HTTP_LIMITS.maxConnections;

server.listen(socketPath, () => {
  // Safety net: the service UMask (0117) already yields 0660; the api reaches it through the group.
  chmodSync(socketPath, 0o660);
  console.log(`[jarvis-agent] Listening on Unix socket ${socketPath}`);
});

const shutdown = (signal: string) => {
  console.log(`[jarvis-agent] Received ${signal}, shutting down`);
  server.close(() => {
    if (existsSync(socketPath)) {
      try {
        unlinkSync(socketPath);
      } catch {
        // Ignore cleanup errors on exit.
      }
    }
    process.exit(0);
  });
};

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
