import express, { type Express, type Request, type Response, type NextFunction } from 'express';
import { createApiRouter } from './routes.js';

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
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    next();
  });

  app.use('/api', createApiRouter());

  // Catch-all JSON 404 for unknown /api/* endpoints
  app.use('/api/*', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  // Global JSON error handler for unexpected runtime errors
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    console.error('Unhandled API error:', err);
    if (res.headersSent) return;
    const message = err instanceof Error ? err.message : 'Internal server error.';
    res.status(500).json({ error: message });
  });

  return app;
}
