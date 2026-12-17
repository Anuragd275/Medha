import { createHash } from 'node:crypto';
import express from 'express';

const SEARCHES_PER_MINUTE = 30;

export function createRoutes({ search, store }) {
    const routes = express.Router();

    // Homescreen
    routes.get('/', (req, res) => res.render('index', { title: 'Medha', endpoint: '/api/search' }));

    // Health check endpoint
    routes.get('/api/health', (req, res) => {
        res.json({ status: 'OK' });
    });

    routes.get('/api/search', async (req, res) => {
        const query = typeof req.query.q === 'string' ? req.query.q.trim() : '';
        if (!query) return res.status(400).json({ error: 'Search query required' });

        try {
            // Only a scrambled address is kept, for this minute
            const address = createHash('sha256').update(String(req.headers['x-real-ip'] ?? req.ip)).digest('hex').slice(0, 16);
            if (!(await store.allow(`ip:${address}`, SEARCHES_PER_MINUTE, 60))) {
                return res.status(429).set('Retry-After', '60').json({ error: 'That was a lot of searches. Try again in a minute.' });
            }
            res.json(await search(query, Number(req.query.page) || 1));
        } catch (err) {
            console.error('Medha execution error:', err);
            res.status(500).json({ error: 'Failed to process search query' });
        }
    });
    return routes;
}
