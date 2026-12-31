import express, { type Express } from 'express';
import { createApiRouter } from './routes';

export function createApp(): Express {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  // Allow up to 10MB JSON bodies for multi-file repo diffs / generated assets
  app.use(express.json({ limit: '10mb' }));

  // Basic security headers for API responses (do not set X-Frame-Options so preview iframe works)
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  app.use('/api', createApiRouter());

  // Catch-all JSON 404 for unknown /api/* endpoints
  app.use('/api/*', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  return app;
}
