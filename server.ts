import { startServer } from './server/index';

startServer().catch((err) => {
  console.error(
    JSON.stringify({
      event: 'server_start_failed',
      message: err instanceof Error ? err.message : 'Unknown error',
    })
  );
  process.exit(1);
});
