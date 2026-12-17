// Compares products with an intent (see rules.js). No database or network here.

import { DEVICES } from './devices.js';

const text = (value) => String(value ?? '').toLowerCase();
const plain = (value) => text(value).replace(/[^a-z0-9]/g, '');
const escape = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const number = (value) => {
    const match = text(value).replace(/(\d),(\d)/g, '$1$2').match(/\d+(?:\.\d+)?/);
    return match ? Number(match[0]) : null;
};
const gigabytes = (value) => {
    const n = number(value);
    return n === null ? null : /\btb\b|\dtb/i.test(String(value)) ? n * 1024 : n;
};
const spec = (product, ...names) => {
    for (const [key, value] of Object.entries(product.specs ?? {})) {
        if (value !== null && value !== '' && names.includes(key.trim().toUpperCase())) return value;
    }
    return null;
};

export const isAvailable = (product) =>
    product.available !== false && Number(product.deal_price) > 0 && !/unavailable|out of stock/i.test(product.stock_status ?? '');

export const matchesPrice = (price, { min, max } = {}) => !(min && price < min) && !(max && price > max);

// Redmi and POCO are sold as Xiaomi too, so the start of the title counts as well
export const matchesBrand = (product, brand) =>
    !brand || plain(product.brand) === plain(brand) || plain(text(product.title).split(/\s+/).slice(0, 4).join(' ')).includes(plain(brand));

// Every word of a model name, as whole words: "17" is not in "iPhone 17e"
export const matchesWords = (product, words) => {
    const title = ` ${text(product.title)} ${text(spec(product, 'PROCESSOR'))} `;
    return words.every((word) => new RegExp(`(?<![a-z0-9])${escape(word)}(?![a-z0-9])`).test(title));
};

// Each test answers true, false, or null when the product doesn't say
const SPEC_TESTS = {
    ram: (p, want) => { const n = gigabytes(spec(p, 'RAM')); return n === null ? null : n >= want; },
    storage: (p, want) => { const n = gigabytes(spec(p, 'ROM')); return n === null ? null : n >= want; },
    battery: (p, want) => { const n = number(spec(p, 'BATTERY')); return n === null || n < 1000 ? null : n >= want; },
    watt: (p, want) => { const n = number(spec(p, 'OUTPUT')); return n === null ? null : n >= want; },
    litre: (p, want) => {
        const n = number(spec(p, 'CAPACITY')) ?? number(text(p.title).match(/(\d+)\s*-?\s*(?:l|ltrs?|lit(?:re|er)s?)\b/)?.[1]);
        return n === null ? null : n >= want;
    },
    inch: (p, want) => { const n = number(spec(p, 'SCREEN_SIZE', 'SCREEN')); return n === null || n > 120 ? null : Math.abs(n - want) <= (want > 20 ? 1 : 0.6); },
    ton: (p, want) => {
        const n = number(spec(p, 'CAPACITY')) ?? number(text(p.title).match(/(\d(?:\.\d+)?)\s*-?\s*ton\b/)?.[1]);
        return n === null ? null : Math.abs(n - want) <= 0.15;       // a "1.5 ton" AC can be 1.42 ton
    },
    star: (p, want) => {
        const n = number(spec(p, 'ENERGY_EFFICIENCY')) ?? number(text(p.title).match(/([1-5])\s*-?\s*star\b/)?.[1]);
        return n === null ? null : n === want;
    },
    fiveG: (p) => /\b5(\.5)?g\b/i.test(`${p.title} ${spec(p, 'NETWORK_SUPPORT', 'NETWORK') ?? ''}`) || null,
    resolution: (p, want) => {
        const found = text(`${spec(p, 'RESOLUTION') ?? ''} ${p.title}`);
        const is = { '4k': /\b4k\b|ultra hd|\buhd\b/, '8k': /\b8k\b/, 'full hd': /full hd|\bfhd\b/, 'hd ready': /hd ready/ }[want];
        return is ? is.test(found) : null;
    },
    panel: (p, want) => new RegExp(want.replace(' ', '\\s?')).test(text(`${spec(p, 'DISPLAY_TECHNOLOGY') ?? ''} ${p.title}`)),
};
export const matchesSpecs = (product, specs) =>
    Object.entries(specs).every(([name, want]) => !SPEC_TESTS[name] || SPEC_TESTS[name](product, want) === true);

const TAG_TESTS = {
    gaming: (p) => /gaming|\b[rg]tx\b/i.test(p.title),
    budget: (p, device) => p.deal_price <= DEVICES[device].budget,
    flagship: (p, device) => p.deal_price >= (DEVICES[device].flagship ?? 0),
    office: (p) => !/gaming|\b[rg]tx\b/i.test(p.title),
    portable: (p) => /portable|personal|tower|thin|light/i.test(p.title) || (number(spec(p, 'SCREEN_SIZE')) ?? 99) <= 14,
    desert: (p) => /desert/i.test(p.title),
};
export const matchesTag = (product, tag, device) =>
    !tag || !TAG_TESTS[tag] || TAG_TESTS[tag](product, device)
    || (product.categories ?? []).some((name) => text(name) === tag);

/* ---------- order ---------- */

export function score(product, intent) {
    const tags = (product.categories ?? []).map(text);
    let points = Math.min(Number(product.discount) || 0, 60) / 2;      // bigger discounts are rarely real
    if (tags.includes('trending')) points += 25;
    if (product.origin === 'amazon_search') points += 10;              // newer models
    if (Number(product.rating) > 0) points += (Number(product.rating) - 3.5) * 8;
    // "under 20000" means the best for that money, not the cheapest
    if (intent.price?.max) points += 35 * (product.deal_price / intent.price.max);
    const ram = gigabytes(spec(product, 'RAM'));
    if (intent.specs?.ram && ram === intent.specs.ram) points += 15;
    const battery = number(spec(product, 'BATTERY'));
    if (intent.specs?.battery && battery === intent.specs.battery) points += 15;
    return points;
}

export function order(products, intent) {
    const by = {
        price_low: (a, b) => a.deal_price - b.deal_price,
        price_high: (a, b) => b.deal_price - a.deal_price,
        discount: (a, b) => (b.discount ?? 0) - (a.discount ?? 0),
    }[intent.sort];
    if (by) return [...products].sort(by);
    const points = new Map(products.map((product) => [product, score(product, intent)]));
    return [...products].sort((a, b) => points.get(b) - points.get(a));
}

// One of each model: colours and repeated listings say the same. Memory sizes differ in price, so they stay.
export function withoutRepeats(products) {
    const seen = new Set();
    return products.filter((product) => {
        const model = text(product.title)
            .replace(/\(([^)]*)\)/g, (_, inner) => (inner.match(/\d+\s*(?:gb|tb)/g) ?? []).join(' '))
            .split('|')[0]
            .replace(/[^a-z0-9 ]/g, ' ')
            .split(/\s+/).slice(0, 9).join(' ');
        const keys = [product.asin ?? product.url, `${model}|${product.deal_price}`];
        if (keys.some((key) => key && seen.has(key))) return false;
        keys.forEach((key) => seen.add(key));
        return true;
    });
}

/* ---------- other products, found by title ---------- */

const AFTER = /^\W*(?:based|flavou?red|free|frothers?|mugs?|jugs?|bottles?|pans?|boilers?|cleaners?|covers?|cases?|stands?|holders?|powder|liquid|detergent|tablets?|descaler|mat|rack|trolley|organi[sz]er|storage|box|bag|stickers?|spare|parts?|polish|lace|laces|charms?)\b/;
const AUDIENCES = {
    men: /\b(?:men|mens|gents|male)\b/, women: /\b(?:women|womens|ladies|female)\b/,
    boys: /\bboys?\b/, girls: /\bgirls?\b/, kids: /\b(?:kids?|children|boys?|girls?)\b/, baby: /\b(?:baby|babies|infants?|toddlers?)\b/,
};
export const termPattern = (term) => text(term).split(/[\s-]+/).filter(Boolean)
    .map((word) => escape(word.replace(/(?<=\w{3})(?:e?s)$/, '')) + '(?:s|es)?').join('[\\s-]*');

// Amazon's results have accessories in between too: covers among the fridges. They are left
// out unless the search asks for one, or nearly nothing else is there.
const EXTRAS = /\b(covers?|stands?|holders?|cleaners?|straps?|stickers?|skins?|spares?|parts|accessor(?:y|ies)|replacements?|organi[sz]ers?|toys?|racks?|keychains?|frothers?|protectors?|descalers?)\b/;
export function withoutExtras(products, asked) {
    if (EXTRAS.test(text(asked))) return products;
    const plainOnes = products.filter(({ title }) => !EXTRAS.test(text(title)));
    if (plainOnes.length < 2) return products;
    const prices = plainOnes.map(({ deal_price }) => deal_price).sort((a, b) => a - b);
    return plainOnes.filter(({ deal_price }) => deal_price >= prices[prices.length >> 1] * 0.1);
}

// Is a deal the same kind of product as what Amazon's search found? Its category tells, and
// without one its price: a "washing machine" for ₹800 is a cleaner or a toy.
// `certain` ones have the right category, `likely` ones only a believable price.
//
// During sales the category is often the name of a campaign, which says nothing.
const CAMPAIGN = /unknown|event|exclusion|offers?\b|\bstore\b|finds|\bsale\b|deals?\b|phase|p13n|\bnode\b|smartchoice|sellers?\b|festiv|\d{4}/;
const kindOf = ({ category }) => (CAMPAIGN.test(text(category)) ? '' : text(category));
export function sameKind(products, listed) {
    const categories = new Set(listed.map(kindOf).filter(Boolean));
    const prices = listed.map(({ deal_price }) => deal_price).sort((a, b) => a - b);
    const middle = prices[prices.length >> 1];
    const result = { certain: [], likely: [] };
    for (const product of products) {
        const name = kindOf(product), part = product.deal_price / middle;
        const known = name && categories.size;
        if (known && categories.has(name) && part >= 0.15) result.certain.push(product);
        else if (!known && part >= 0.3 && part <= 3) result.likely.push(product);
    }
    return result;
}

// Synonyms that are as exact as the product's name: the same last word and no fewer words, as
// "sports shoe" for "running shoe". A lone "bat" instead of "cricket bat" can be anything.
const closeTerms = (intent) => {
    const words = (term) => text(term).split(/[\s-]+/);
    const name = words(intent.product);
    return [intent.product, ...intent.synonyms.filter((term) =>
        words(term).length >= name.length && new RegExp(`\\b${termPattern(name.at(-1))}$`).test(text(term)))];
};

// Whether the title is about this product, and doesn't just mention it: "Cleaner for
// Washing Machine" and "Washing Machine Cover" are not washing machines.
export function isAbout(product, intent, strict = false) {
    const title = text(product.title).replace(/['’]/g, '');
    if (intent.exclude.some((word) => word && new RegExp(`\\b${termPattern(word)}\\b`).test(title))) return false;
    if (intent.audience) {
        const others = intent.audience === 'men' ? ['women'] : intent.audience === 'women' ? ['men'] : [];
        if (!AUDIENCES[intent.audience]?.test(title) && others.some((name) => AUDIENCES[name].test(title))) return false;
        if (!AUDIENCES[intent.audience]?.test(title) && !/unisex/.test(title)) return false;
    }
    return (strict ? closeTerms(intent) : [intent.product, ...intent.synonyms]).filter(Boolean).some((term) => {
        const match = new RegExp(`\\b${termPattern(term)}\\b`).exec(title);
        if (!match || match.index > (strict ? 55 : 80)) return false;
        const before = title.slice(0, match.index), after = title.slice(match.index + match[0].length);
        return !/\b(?:for|with|compatible|fits|suitable for|like)\s+(?:[\w,&/]+\s+){0,3}$/.test(before) && !AFTER.test(after);
    });
}
