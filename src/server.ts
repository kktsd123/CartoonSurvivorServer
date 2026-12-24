import { buildApp } from './app.js';
import { loadConfig } from './config.js';

try {
  process.loadEnvFile();
} catch {
  // .env 可选；容器部署时直接使用环境变量
}

const config = loadConfig(process.env);
const app = await buildApp({ config });

const shutdown = async (signal: string) => {
  app.log.info({ signal }, 'shutting down');
  await app.close();
  process.exit(0);
};
process.once('SIGINT', () => void shutdown('SIGINT'));
process.once('SIGTERM', () => void shutdown('SIGTERM'));

try {
  await app.listen({ host: config.host, port: config.port });
} catch (err) {
  app.log.error({ err }, 'failed to start');
  process.exit(1);
}
