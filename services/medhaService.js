// One search, from the typed text to the products.
//
// 1. Understand it: the rules first, the language model only if words are left over.
// 2. Find products: the device collections, or recent deals and then Amazon's search.
// 3. Too few? Drop the least important wishes one by one, and say so.
//
// Every outside service may fail: the search then goes on with what is left.

import { BRANDS, DEVICES } from './devices.js';
import { matchesBrand, matchesPrice, matchesSpecs, matchesTag, matchesWords, isAbout, order, sameKind, withoutExtras, withoutRepeats } from './match.js';
import { normalise, parseRules } from './rules.js';

const PAGE_SIZE = 20;
const ENOUGH = 4;               // fewer results than this, and Amazon is asked as well
const ENOUGH_TO_COMPARE = 3;    // Amazon results needed to judge the deals by
const INTENT_DAYS = 30;
const SUGGESTIONS = ['Phones under 15000', 'Laptops under 50000', 'Running shoes for men'];
const PRICE_STEPS = [300, 500, 1000, 1500, 2000, 3000, 5000, 7500, 10000, 15000, 20000, 30000, 50000];

const rupees = (n) => `₹${Number(n).toLocaleString('en-IN')}`;
const capital = (text) => text.charAt(0).toUpperCase() + text.slice(1);
const inSentence = (label) => (/^[A-Z]{2}/.test(label) ? label : label.toLowerCase());

export function createMedha({ devices, deals, amazon, readWithAi, store, aiDailyLimit, tag, log = console }) {
    const safely = async (name, task, fallback) => {
        try {
            return await task();
        } catch (error) {
            log.error(`${name} failed: ${error.message}`);
            return fallback;
        }
    };
    const productsOf = (device) => safely('devices', () => devices(device), []);
    const fromAmazon = (intent) => safely('amazon', () => amazon(intent), []);
    const fromDeals = (intent) => safely('deals', () => deals(intent), []);

    /* ---------- 1. what is wanted ---------- */

    async function understand(text) {
        const rules = parseRules(text);
        if ((rules.device || rules.brand) && !rules.rest.length) return rules;
        if (rules.line && rules.rest.length <= 3) return rules;              // "macbook air m4"
        if (rules.device && rules.rest.length <= 3) {
            // Perhaps a model that we have: "realme p4"
            const products = await productsOf(rules.device);
            if (products.some((product) => matchesWords(product, rules.words) && matchesBrand(product, rules.brand))) return rules;
        }

        const key = normalise(text);
        let intent = await store.get('intent', key);
        if (!intent && (await store.allow('ai', aiDailyLimit, 86400))) {
            intent = await readWithAi(text);
            if (intent) await store.set('intent', key, intent, INTENT_DAYS * 86400);
        }
        if (!intent) return rules;                           // no model: the rules' best guess
        if (intent.kind !== 'shop') return intent;
        // The model sometimes gives a device as the product: "laptop"
        const named = intent.product && parseRules(intent.product);
        const device = intent.device ?? (named ? (named.rest.length ? null : named.device) : rules.device);
        return {
            ...intent,
            device,
            product: device ? null : intent.product ?? rules.product,
            // The model sometimes forgets these
            brand: intent.brand ?? rules.brand,
            audience: intent.audience ?? rules.audience,
            // Numbers are read more reliably by the rules
            price: Object.keys(rules.price).length ? rules.price : intent.price,
            specs: { ...intent.specs, ...rules.specs },
        };
    }

    /* ---------- 2 and 3. products ---------- */

    const fits = (products, intent) => products.filter((product) =>
        matchesPrice(product.deal_price, intent.price)
        && matchesBrand(product, intent.brand)
        && matchesWords(product, intent.words)
        && matchesSpecs(product, intent.specs)
        && matchesTag(product, intent.tag, intent.device));

    // The same search with one wish less each time, the least important first
    function relaxed(intent) {
        const steps = [];
        let current = intent;
        const step = (change, note) => {
            current = { ...current, ...change };
            steps.push({ intent: current, note });
        };
        const { min, max } = intent.price;
        if (intent.tag) step({ tag: null }, `not only ${intent.tag} ones`);
        if (Object.keys(intent.specs).length) step({ specs: {} }, 'not all the specs match');
        if (max) step({ price: { max: Math.round(max * 1.25) }, sort: 'price_low' }, `a little above ${rupees(max)}`);
        else if (min) step({ price: {} }, `below ${rupees(min)}`);
        // "macbook air m4": first any MacBook Air, then any MacBook
        for (let n = intent.words.length - 1; n >= 0; n--) step({ words: intent.words.slice(0, n) }, 'other models');
        if (intent.brand) step({ brand: null }, 'other brands');
        if (max) step({ price: {}, sort: 'price_low' }, `above ${rupees(max)}`);
        return steps;
    }

    async function findDevices(intent) {
        const all = await productsOf(intent.device);
        const exact = withoutRepeats(order(fits(all, intent), intent));
        if (exact.length >= ENOUGH) return { products: exact, all };

        // Amazon's results state their specs only in the title, so just the ones it gets wrong are checked
        const { ton, inch } = intent.specs;
        const more = (await fromAmazon(intent)).filter((product) =>
            matchesWords(product, intent.words)
            && matchesTag(product, intent.tag, intent.device)
            && (!ton || matchesSpecs(product, { ton }))
            && (!inch || new RegExp(`(?<![\\d.])${inch}(?![\\d.])`).test(product.title)));
        const found = withoutRepeats([...exact, ...more]);
        if (found.length) return { products: found, all };

        for (const { intent: wider, note } of relaxed(intent)) {
            const products = withoutRepeats(order(fits(all, wider), wider));
            if (products.length) {
                const label = inSentence(DEVICES[intent.device].label);
                return { products, all, notice: `No exact match. These are the closest ${label}: ${note}.` };
            }
        }
        return { products: [], all };
    }

    async function findOthers(intent) {
        const withWords = (products) => products.filter((product) => matchesWords(product, intent.words));
        // Deals found by their title can be something else, so they are compared with Amazon's results
        const asked = [intent.product, ...intent.words].join(' ');
        const [matching, found] = await Promise.all([fromDeals(intent), fromAmazon(intent)]);
        const listed = withoutExtras(found, asked);
        const { certain, likely } = listed.length >= ENOUGH_TO_COMPARE
            ? sameKind(withWords(matching), listed)
            : { certain: withWords(matching).filter((product) => isAbout(product, intent, true)), likely: [] };
        const exact = withWords(listed);
        // Amazon's own order is already the best one for what was typed
        const chosen = exact.length ? exact : listed;
        const exactly = likely.filter((product) => isAbout(product, intent, true));
        const products = withoutRepeats(withoutExtras([...order(certain, intent), ...chosen, ...order(exactly, intent)], asked));
        if (products.length) return { products: intent.sort === 'relevance' ? products : order(products, intent) };

        const { min, max } = intent.price;
        if (max || min || intent.brand) {
            const wider = { ...intent, price: {}, brand: null, sort: max ? 'price_low' : 'relevance' };
            const [deals, amazon] = await Promise.all([fromDeals(wider), fromAmazon(wider)]);
            const others = withoutRepeats([...(amazon.length >= ENOUGH_TO_COMPARE ? sameKind(withWords(deals), amazon).certain : withWords(deals)), ...amazon]);
            if (others.length) {
                const wish = [intent.brand && `from ${capital(intent.brand)}`, max ? `under ${rupees(max)}` : min && `above ${rupees(min)}`];
                return { products: order(others, wider), notice: `Nothing ${wish.filter(Boolean).join(' ')} right now. Here are others.` };
            }
        }
        return { products: [] };
    }

    /* ---------- the answer ---------- */

    // Suggestions that narrow the search down, and that would give results
    function chipsFor(intent, products, all = []) {
        if (intent.device) {
            return DEVICES[intent.device].chips.filter((chip) => {
                const { price, specs, tag: chipTag } = parseRules(`${DEVICES[intent.device].words[0]} ${chip}`);
                if (price.max && intent.price.max && price.max >= intent.price.max) return false;
                if (price.max && intent.price.min >= price.max) return false;
                if (Object.keys(specs).some((name) => intent.specs[name] !== undefined)) return false;
                if (chipTag && intent.tag) return false;
                const narrower = { ...intent, price: { ...intent.price, ...price }, specs: { ...intent.specs, ...specs }, tag: chipTag ?? intent.tag };
                return fits(all, narrower).length > 0;
            }).slice(0, 4);
        }
        const chips = [];
        const prices = products.map((product) => product.deal_price).sort((a, b) => a - b);
        if (prices.length >= 6) {
            const step = PRICE_STEPS.find((n) => n >= prices[Math.floor(prices.length / 2)]);
            if (step && step < prices.at(-1) && !(intent.price.max <= step)) chips.push(`Under ${step}`);
        }
        if (!intent.brand) {
            const brands = new Map();
            for (const { brand } of products) {
                if (brand && brand.length <= 20 && !/^generic$/i.test(brand)) brands.set(brand, (brands.get(brand) ?? 0) + 1);
            }
            chips.push(...[...brands].filter(([, n]) => n > 1).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([brand]) => brand));
        }
        return chips;
    }

    const amazonLink = (text) => `https://www.amazon.in/s?${new URLSearchParams({ k: text, tag })}`;

    // The app shows the question with the chips below it, and no products
    const ask = (question, chips, extra = {}) => ({
        needs_clarification: true,
        refinement_question: question,
        quick_chips: chips,
        collection: null,
        deduplicatedResults: [],
        ...extra,
    });

    return async function search(rawText, page = 1) {
        const text = String(rawText ?? '').trim().slice(0, 200);
        const intent = await understand(text);

        if (intent.kind === 'vague') {
            return ask(intent.reply || 'What kind of product do you have in mind?', intent.ideas.length ? intent.ideas.map(capital) : SUGGESTIONS);
        }
        if (intent.kind === 'nonsense') {
            return ask(intent.reply || "That's not something I can put in a shopping bag. What are you looking for?", SUGGESTIONS);
        }
        if (!intent.device && !intent.product) {
            const brand = BRANDS.includes(intent.brand) && capital(intent.brand);
            return brand
                ? ask(`What would you like from ${brand}?`, [`${brand} phones`, `${brand} laptops`, `${brand} TVs`])
                : ask('What are you looking for?', SUGGESTIONS);
        }

        const { products, all, notice = null } = await (intent.device ? findDevices(intent) : findOthers(intent));
        const more_url = amazonLink(text);
        if (!products.length) {
            return ask("I couldn't find that right now. You can look on Amazon, or try one of these.", SUGGESTIONS, { more_url });
        }
        const from = (Math.max(1, page) - 1) * PAGE_SIZE;
        return {
            collection: intent.device,
            label: intent.device ? DEVICES[intent.device].label : capital(intent.product),
            notice,
            more_url,
            deduplicatedResults: products.slice(from, from + PAGE_SIZE),
            refinement: { question: null, chips: chipsFor(intent, products, all) },
        };
    };
}
