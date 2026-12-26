import { buildApp } from './app.js';
import { loadConfig } from './config.js';

try { process.loadEnvFile(); } catch { /* optional .env */ }
const config = loadConfig(process.env);
const app = await buildApp({ config });

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    app.log.info({ signal }, 'shutting down');
    void app.close().then(() => process.exit(0));
  });
}

try { await app.listen({ host: config.host, port: config.port }); }
catch (err) { app.log.error({ err }, 'failed to start'); process.exit(1); }
