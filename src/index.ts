import Fastify from 'fastify';
import fastifyWebsocket from '@fastify/websocket';
import fastifyStatic from '@fastify/static';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { config } from './config.js';
import { logger } from './logger.js';
import { initSchema } from './storage.js';
import { handleConnection } from './ws-handler.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const publicDir = join(__dirname, '..', 'public');

async function start(): Promise<void> {
  initSchema();

  const app = Fastify({ logger: false, bodyLimit: 10 * 1024 * 1024 });

  await app.register(fastifyWebsocket, {
    options: { maxPayload: 1024 * 1024 }, // 1 MB max single message
  });

  await app.register(fastifyStatic, {
    root: publicDir,
    prefix: '/',
  });

  app.get('/health', async () => ({ status: 'ok', uptime: process.uptime() }));

  app.register(async (instance) => {
    instance.get('/ws', { websocket: true }, (socket /* WebSocket */) => {
      handleConnection(socket);
    });
  });

  try {
    await app.listen({ port: config.server.port, host: config.server.host });
    logger.info(
      { port: config.server.port, host: config.server.host },
      `🎙️  Voice-First Assistant Hub listening — open http://localhost:${config.server.port}`,
    );
  } catch (err) {
    logger.fatal({ err }, 'Failed to start server');
    process.exit(1);
  }
}

process.on('unhandledRejection', (reason) => {
  logger.error({ reason }, 'Unhandled promise rejection');
});

process.on('uncaughtException', (err) => {
  logger.fatal({ err }, 'Uncaught exception');
  process.exit(1);
});

start().catch((err) => {
  logger.fatal({ err }, 'Startup error');
  process.exit(1);
});
