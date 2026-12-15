import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { createFxGatewayServer, resolveDefaultPaths } from './server.js';
import type { FeedMode } from './types.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const defaultPaths = resolveDefaultPaths(__dirname);
const dbPath = process.env.QF_GATEWAY_DB_PATH ?? defaultPaths.dbPath;
const holdoutLockFilePath = process.env.QF_HOLDOUT_LOCK_PATH ?? defaultPaths.holdoutLockFilePath;
const port = Number(process.env.QF_GATEWAY_PORT ?? 4010);
const host = process.env.QF_GATEWAY_HOST ?? '127.0.0.1';
const initialMode: FeedMode =
  process.env.QF_FEED_MODE === 'OFFLINE_REPLAY' ? 'OFFLINE_REPLAY' : 'LIVE_PUBLIC';

const gateway = createFxGatewayServer({
  dbPath,
  holdoutLockFilePath,
  port,
  host,
  initialMode,
  allowLiveNetwork: process.env.QF_OFFLINE_ONLY !== '1',
});

const bound = await gateway.listen();
console.log(
  `[QuantForge FX Gateway] Listening on http://${bound.host}:${bound.port} (mode=${gateway.marketHub.getMode()}, paper-only=true)`,
);

if (gateway.marketHub.getMode() === 'LIVE_PUBLIC') {
  void gateway.marketHub.refreshLiveQuotesIfEnabled();
}

const shutdown = async () => {
  await gateway.close();
  process.exit(0);
};
process.on('SIGINT', () => void shutdown());
process.on('SIGTERM', () => void shutdown());
