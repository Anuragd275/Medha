// Where Medha finds products: the device collections, recent deals, and Amazon's search.
// All return products in the shape of the device collections, which the app reads.

import { DEVICES } from './devices.js';
import { isAbout, isAvailable, matchesBrand, matchesPrice, termPattern } from './match.js';

const DEVICE_CACHE = 5 * 60 * 1000;
const AMAZON_HOURS = 6;
const MAX_DISCOUNT = 95;          // above this the price is nearly always wrong

// The products of one device that can be bought. A few hundred at most, so they are kept
// in memory for a few minutes and compared here, whatever way their specs are written.
export function createDeviceSource(db, { now = Date.now } = {}) {
    const kept = new Map();
    return async (device) => {
        const hit = kept.get(device);
        if (hit && now() - hit.at < DEVICE_CACHE) return hit.products;
        try {
            const offered = (await db.collection(device)
                .find({ available: { $ne: false }, deal_price: { $gt: 0 } })
                .limit(1000).toArray()).filter(isAvailable);
            // `available` is missing until Amazon has confirmed the product once
            const confirmed = offered.filter((product) => product.available === true);
            const products = confirmed.length ? confirmed : offered;
            kept.set(device, { at: now(), products });
            return products;
        } catch (error) {
            if (hit) return hit.products;        // old ones beat none
            throw error;
        }
    };
}

// Deals with prices checked on Amazon by the deals pipeline
const fromDeal = (doc) => ({
    _id: doc.pid,
    asin: doc.asin,
    title: doc.product?.title,
    brand: doc.product?.brand,
    category: doc.product?.category,
    image: doc.product?.image_url,
    images: doc.product?.images ?? [],
    deal_price: doc.pricing?.deal_price,
    mrp: doc.pricing?.original_price ?? doc.pricing?.deal_price,
    discount: doc.pricing?.discount_pct ?? 0,
    rating: null,
    url: doc.links?.affiliate_url,
    stock_status: 'In stock',
    last_checked_at: doc.pricing?.verified_at,
    specs: {},
    source: 'deals',
});

export function createDealSource(master) {
    return async (intent) => {
        const terms = [intent.product, ...intent.synonyms].filter(Boolean).map(termPattern).filter(Boolean);
        if (!terms.length) return [];
        const docs = await master.find({
            'deal.is_live': true,
            'availability.status': { $in: ['in_stock', 'low_stock'] },
            'source.origin': { $nin: ['catalogue', 'price_tracking'] },
            'pricing.source': 'amazon_api',
            'product.title': { $regex: terms.map((term) => `\\b${term}`).join('|'), $options: 'i' },
        }, {
            projection: { pid: 1, asin: 1, product: 1, pricing: 1, 'links.affiliate_url': 1 },
        }).sort({ created_at: -1 }).limit(300).maxTimeMS(4000).toArray();
        return docs.map(fromDeal).filter((product) =>
            product.deal_price > 0 && product.discount <= MAX_DISCOUNT
            && matchesPrice(product.deal_price, intent.price)
            && matchesBrand(product, intent.brand)
            && isAbout(product, intent));
    };
}

const fromAmazon = (item, now) => ({
    _id: item.product_id,
    asin: item.product_id,
    title: item.title,
    brand: item.brand,
    category: item.category,
    image: item.image_url,
    images: (item.images ?? []).slice(0, 8),
    deal_price: item.deal_price,
    mrp: item.original_price ?? item.deal_price,
    discount: item.discount ?? 0,
    rating: null,
    url: item.product_url,
    stock_status: item.stock_status ?? 'In stock',
    last_checked_at: new Date(now).toUTCString(),
    specs: {},
    featured_bullets: (item.features ?? []).slice(0, 8),
    source: 'amazon',
});

export const amazonKeywords = (intent) => [
    intent.brand,
    ...(intent.device
        ? [...intent.words, /^(?:iphone|galaxy|macbook|ipad)$/.test(intent.words[0]) ? '' : DEVICES[intent.device].keywords]
        : [...intent.words, intent.product, intent.audience && !new RegExp(`\\b${intent.audience}\\b`).test(intent.product) ? `for ${intent.audience}` : '']),
    intent.specs.ram && `${intent.specs.ram}GB RAM`,
    intent.specs.storage && `${intent.specs.storage}GB`,
    intent.specs.inch && `${intent.specs.inch} inch`,
    intent.specs.ton && `${intent.specs.ton} ton`,
    intent.specs.litre && `${intent.specs.litre} litre`,
    intent.specs.battery && `${intent.specs.battery}mAh`,
].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();

// Amazon's own search, through the product lookup service. Results are kept for a few
// hours; `store.allow` keeps it from using up the requests that the price checks need.
export function createAmazonSource({ baseUrl, apiKey, store, dailyLimit, timeout = 6000, fetch = globalThis.fetch, now = Date.now }) {
    return async (intent) => {
        if (!baseUrl || !apiKey) return [];
        const params = new URLSearchParams({ keywords: amazonKeywords(intent), count: '10' });
        if (intent.price.min) params.set('min_price', String(Math.floor(intent.price.min)));
        if (intent.price.max) params.set('max_price', String(Math.ceil(intent.price.max)));
        const key = params.toString();

        let items = await store.get('amazon', key);
        if (!items) {
            if (!(await store.allow('amazon', dailyLimit, 86400))) return [];
            const response = await fetch(`${baseUrl}/api/v1/search?${key}`, {
                headers: { 'X-API-Key': apiKey },
                signal: AbortSignal.timeout(timeout),
            });
            if (!response.ok) throw new Error(`product search answered ${response.status}`);
            items = ((await response.json()).results ?? [])
                .filter((item) => item.title && item.image_url && item.product_url && item.deal_price > 0
                    && /^IN_STOCK/.test(item.availability_type ?? '') && (item.discount ?? 0) <= MAX_DISCOUNT)
                .map((item) => fromAmazon(item, now()));
            await store.set('amazon', key, items, AMAZON_HOURS * 3600);
        }
        return items.filter((product) => matchesPrice(product.deal_price, intent.price)
            && matchesBrand(product, intent.brand)
            && (!intent.device || DEVICES[intent.device].amazon.test(product.category ?? '')));
    };
}
