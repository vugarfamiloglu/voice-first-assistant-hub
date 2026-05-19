import { initSchema } from '../src/storage.js';
import { logger } from '../src/logger.js';
import { config } from '../src/config.js';

try {
  initSchema();
  logger.info({ path: config.dbPath }, 'Database schema is ready');
  process.exit(0);
} catch (err) {
  logger.fatal({ err }, 'Failed to initialize database');
  process.exit(1);
}
