import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { createRoutes, MAX_QUERY_LENGTH } from './routes.js';

test('searches have a hard limit', async (t) => {
    const asked = [];
    let counted = 0;
    const app = express().use(createRoutes({
        search: async (query) => { asked.push(query); return { results: [] }; },
        store: { allow: async () => { counted += 1; return true; } },
    }));
    const server = app.listen(0);
    t.after(() => server.close());
    await new Promise((resolve) => server.once('listening', resolve));
    const get = (q) => fetch(`http://127.0.0.1:${server.address().port}/api/search?q=${encodeURIComponent(q)}`);

    const longest = 'x'.repeat(MAX_QUERY_LENGTH);
    assert.equal(MAX_QUERY_LENGTH, 100);
    assert.equal((await get(`  ${longest}  `)).status, 200);          // spaces around it do not count
    const refused = await get(`${longest}x`);
    assert.equal(refused.status, 400);
    assert.match((await refused.json()).error, /at most 100 characters/);
    assert.equal((await get('  ')).status, 400);
    assert.deepEqual(asked, [longest]);
    assert.equal(counted, 1);
});
