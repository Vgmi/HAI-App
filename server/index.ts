import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { API_JSON_LIMIT_KB } from '../src/config';
import { createApiRouter } from './apiRouter';
import { assertCryptoSecrets, type CryptoEnv } from './lib/crypto';
import { errorHandler } from './lib/errors';
import { requestLogger } from './lib/log';

const PORT = 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

export const REQUIRED_CRYPTO_SECRETS = [
  'HIDDEN_TEXT_SECRET',
  'KEY_ENCRYPTION_SECRET',
] as const;

/**
 * Verifies required encryption secrets on startup.
 * Refuses to start (throws) in production or when STRICT_SECRETS=true if any
 * secret is missing or shorter than 32 characters. In local preview dev without
 * secrets configured yet, emits a clear warning while runtime encrypt/decrypt
 * calls continue to strictly reject with 503 crypto_secret_missing.
 */
export function verifyStartupSecrets(
  env: CryptoEnv = process.env,
  strict = env.NODE_ENV === 'production' || env.STRICT_SECRETS === 'true'
): boolean {
  try {
    assertCryptoSecrets(REQUIRED_CRYPTO_SECRETS, env);
    return true;
  } catch (err) {
    if (strict) {
      throw err;
    }
    console.warn(
      JSON.stringify({
        event: 'crypto_secret_warning',
        secrets: REQUIRED_CRYPTO_SECRETS,
        message:
          err instanceof Error
            ? err.message
            : 'Required encryption secret is missing or shorter than 32 characters.',
      })
    );
    return false;
  }
}

export function createApp(): express.Express {
  const app = express();

  app.disable('x-powered-by');

  // Mount HAI backend API routes with request logging, 100 KB JSON limit, and one final error handler
  app.use('/api', (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });
  app.use('/api', requestLogger);
  app.use('/api', express.json({ limit: `${API_JSON_LIMIT_KB}kb` }));
  app.use('/api', createApiRouter());
  app.use('/api', errorHandler);

  return app;
}

export async function startServer(): Promise<void> {
  verifyStartupSecrets(process.env, IS_PROD || process.env.STRICT_SECRETS === 'true');
  const app = createApp();

  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: process.env.DISABLE_HMR !== 'true',
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.use(errorHandler);

  app.listen(PORT, '0.0.0.0', () => {
    console.info(
      JSON.stringify({
        event: 'server_started',
        port: PORT,
        mode: IS_PROD ? 'production' : 'development',
      })
    );
  });
}

const isDirectRun =
  typeof process.argv[1] === 'string' &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isDirectRun) {
  startServer().catch((err) => {
    console.error(
      JSON.stringify({
        event: 'server_start_failed',
        message: err instanceof Error ? err.message : 'Unknown error',
      })
    );
    process.exit(1);
  });
}
