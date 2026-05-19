import pino from 'pino';
import { config } from './config.js';

export const logger = pino({
  level: config.server.logLevel,
  transport: {
    target: 'pino-pretty',
    options: { colorize: true, translateTime: 'SYS:HH:MM:ss.l', ignore: 'pid,hostname' },
  },
});

export type Logger = typeof logger;
