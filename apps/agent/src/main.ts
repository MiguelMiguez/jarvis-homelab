import { chmodSync, existsSync, unlinkSync } from 'node:fs';
import { createAgentServer } from './server.js';

const socketPath = process.env.JARVIS_AGENT_SOCKET || '/run/jarvis-agent/agent.sock';

if (existsSync(socketPath)) {
  unlinkSync(socketPath);
}

const server = createAgentServer();

server.listen(socketPath, () => {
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
