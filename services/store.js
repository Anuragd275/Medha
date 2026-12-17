// Saved answers and daily limits, in MongoDB so that all server instances share them.
// `buysmart.medha_store`; every document has `expires_at` and is deleted after it.
//
// Nothing here may break a search: if the database doesn't answer, there is simply no
// saved answer. Limits then count within this process only.

import { createHash } from 'node:crypto';

const MEMORY_SIZE = 500;
const hash = (text) => createHash('sha256').update(text).digest('hex').slice(0, 32);

export function createStore(collection, { now = Date.now, log = console } = {}) {
    const memory = new Map();     // key -> { value, until }
    const counts = new Map();     // key -> { n, until }
    let ready = null;
    let warned = false;

    const attempt = async (task) => {
        try {
            ready ??= collection.createIndex({ expires_at: 1 }, { expireAfterSeconds: 0, name: 'ttl' }).catch(() => {});
            await ready;
            return await task();
        } catch (error) {
            if (!warned) log.warn(`Medha store unavailable: ${error.message}`);
            warned = true;
            return undefined;
        }
    };
    const remember = (key, value, until) => {
        memory.delete(key);
        memory.set(key, { value, until });
        if (memory.size > MEMORY_SIZE) memory.delete(memory.keys().next().value);
    };

    return {
        async get(kind, text) {
            const key = `${kind}:${hash(text)}`;
            const kept = memory.get(key);
            if (kept?.until > now()) return kept.value;
            const doc = await attempt(() => collection.findOne({ _id: key }));
            // MongoDB deletes expired documents about once a minute
            if (!doc || doc.expires_at.getTime() <= now()) return undefined;
            remember(key, doc.value, doc.expires_at.getTime());
            return doc.value;
        },

        async set(kind, text, value, seconds) {
            const key = `${kind}:${hash(text)}`;
            const until = now() + seconds * 1000;
            remember(key, value, until);
            await attempt(() => collection.updateOne(
                { _id: key }, { $set: { value, expires_at: new Date(until) } }, { upsert: true }
            ));
        },

        // Counts one use. false once `limit` uses were made in this period.
        async allow(name, limit, seconds) {
            const period = Math.floor(now() / 1000 / seconds);
            const key = `count:${hash(name)}:${seconds}:${period}`;
            const until = (period + 1) * seconds * 1000;
            const local = counts.get(key) ?? { n: 0, until };
            local.n += 1;
            counts.set(key, local);
            if (counts.size > MEMORY_SIZE) for (const [k, c] of counts) if (c.until <= now()) counts.delete(k);
            if (local.n > limit) return false;
            const doc = await attempt(() => collection.findOneAndUpdate(
                { _id: key },
                { $inc: { n: 1 }, $setOnInsert: { expires_at: new Date(until) } },
                { upsert: true, returnDocument: 'after' }
            ));
            return (doc?.n ?? local.n) <= limit;
        },
    };
}
