// Understands simple searches without the language model, in English and Hinglish:
// "phones under 20000", "samsung 5g phone 8gb ram", "15 hazar tak ka phone".
//
// It answers at once and costs nothing, and it keeps Medha working when the model is down.

import { ACCESSORY, BRANDS, BRAND_ALIASES, DEVICES, LINES } from './devices.js';

const FILLER = new Set((
    'a an the and or of for in on at to from by with without is are it this that my me i we you your please pls plz ' +
    'best top good great nice latest new popular famous value money quality original branded rated trending model models ' +
    'show find search buy buying need want looking look get give suggest recommend which what some any all list price prices ' +
    'priced rate cost range rs inr rupee rupees only online india amazon flipkart product products device devices item items ' +
    'deal deals offer offers sale discount discounts under budget cheap affordable ' +
    'smart android wifi wi fi inverter split led battery camera display screen storage ram rom ssd support fast charging ' +
    'ka ki ke ko se me mein mai hai ho hain wala wali wale waala chahiye chaiye chahie mujhe muje mera dikhao dikha batao bata ' +
    'do de dena lena leni koi acha accha achha acchi achi sabse sasta saste sasti badhiya aur ek ya liye tak andar niche neeche'
).split(' '));

const UNIT = '(?!\\s*(?:mah|gb|tb|g\\b|inch|"|w\\b|watts?|ton|l\\b|lit|hz|mp|star|%))';
const N = `(\\d+(?:\\.\\d+)?)${UNIT}`;

// "20,000" "20k" "1.5 lakh" "15 hazar" -> plain numbers
export function normalise(text) {
    return String(text ?? '')
        .normalize('NFKC')
        .toLowerCase()
        .slice(0, 200)
        .replace(/[₹]/g, ' ')
        .replace(/\brs\.?\s*(?=\d)/g, ' ')
        .replace(/(\d),(?=\d{2,3}\b)/g, '$1')
        .replace(/\/-/g, ' ')
        .replace(/”|″|''/g, '"')
        .replace(/(\d+(?:\.\d+)?)\s*(?:-|to|se)\s*(\d+(?:\.\d+)?)\s*(k|hazar|hajar|hazaar|thousand|lakhs?|lacs?)\b/g, '$1$3-$2$3')
        .replace(/(\d+(?:\.\d+)?)\s*(?:lakhs?|lacs?)\b/g, (_, n) => String(Math.round(n * 100000)))
        .replace(/(\d+(?:\.\d+)?)\s*(?:hazar|hajar|hazaar|thousand)\b/g, (_, n) => String(Math.round(n * 1000)))
        // 4k and 8k are resolutions, also in "43 inch 4k"
        .replace(/(\d+(?:\.\d+)?)k\b/g, (all, n) => (Number(n) === 4 || Number(n) === 8 ? all : String(Math.round(n * 1000))))
        .replace(/[^\p{L}\p{N}.+"\-<>\s]/gu, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

// Takes the last match out of the text, so "phones under 20000 under 15000" (a tapped chip) means 15000
function take(state, pattern) {
    const matches = [...state.text.matchAll(new RegExp(pattern, 'g'))];
    if (!matches.length) return null;
    state.text = state.text.replace(new RegExp(pattern, 'g'), ' ').replace(/\s+/g, ' ');
    return matches.at(-1);
}

function readPrice(state) {
    const found = {};
    const between = take(state, `(?:between |from )?\\b${N}\\s*(?:-|to|and|se)\\s*${N}`);
    if (between && Number(between[2]) >= 100 && Number(between[2]) > Number(between[1])) {
        found.min = Number(between[1]);
        found.max = Number(between[2]);
    }
    const max = take(state, `(?:under|below|less than|upto|up to|within|max(?:imum)?|budget(?: of| is)?|<)\\s*${N}(?:\\s*(?:tak|max))?`)
        ?? take(state, `\\b${N}\\s*(?:tak|se kam|ke andar|ke ander|ke niche|ke neeche|ke under|ke bhitar|or less|and below|or below|under|below|max|budget)\\b`);
    const min = take(state, `(?:above|over|more than|starting(?: from)?|min(?:imum)?|>)\\s*${N}`)
        ?? take(state, `\\b${N}\\s*(?:se upar|se jyada|se zyada|ke upar|and above|or more|or above)`);
    const around = take(state, `(?:around|about|approx(?:imately)?|near|nearly|lagbhag|karib|kareeb)\\s*${N}`)
        ?? take(state, `\\b${N}\\s*ke (?:aas ?paas|karib|kareeb)`);
    if (max) {
        found.max = Number(max[1]);
        if (found.min >= found.max) delete found.min;
    }
    if (min) found.min = Number(min[1]);
    if (around && !max) {
        found.min = Math.round(around[1] * 0.8);
        found.max = Math.round(around[1] * 1.2);
    }
    return found;
}

function readSpecs(state, device) {
    const specs = {};
    const number = (match) => (match ? Number(match[1]) : undefined);
    const gb = (match) => (match ? Number(match[1]) * (match[2] === 'tb' ? 1024 : 1) : undefined);

    specs.ram = number(take(state, '\\b(\\d+)\\s*gb\\s*ram\\b') ?? take(state, '\\bram\\s*(\\d+)\\s*gb\\b'));
    const size = gb(take(state, '\\b(\\d+)\\s*(gb|tb)\\s*(?:rom|storage|ssd|hdd|internal|memory)?'));
    if (size >= 32) specs.storage = size;
    else if (size && !specs.ram) specs.ram = size;
    specs.battery = number(take(state, '\\b(\\d{4,5})\\s*mah\\b'));
    specs.inch = number(take(state, '\\b(\\d+(?:\\.\\d+)?)\\s*-?\\s*(?:inch(?:es)?\\b|")'));
    specs.ton = number(take(state, '\\b(\\d(?:\\.\\d+)?)\\s*-?\\s*ton\\b'));
    specs.star = number(take(state, '\\b([1-5])\\s*-?\\s*star\\b'));
    specs.litre = number(take(state, '\\b(\\d+)\\s*-?\\s*(?:l|ltrs?|lit(?:re|er)s?)\\b'));
    specs.watt = number(take(state, '\\b(\\d+(?:\\.\\d+)?)\\s*(?:w|watts?)\\b'));
    if (take(state, '\\b5\\s?g\\b')) specs.fiveG = true;
    const resolution = take(state, '\\b(4k|8k|ultra hd|uhd|full hd|fhd|hd ready)\\b');
    if (resolution) specs.resolution = { 'ultra hd': '4k', uhd: '4k', fhd: 'full hd' }[resolution[1]] ?? resolution[1];
    const panel = take(state, '\\b(qled|oled|mini led)\\b');
    if (panel) specs.panel = panel[1];

    if (device === 'powerbank' && !specs.battery) specs.battery = number(take(state, '\\b(5000|10000|15000|20000|25000|27000|30000|40000|50000)\\b'));
    return Object.fromEntries(Object.entries(specs).filter(([, value]) => value !== undefined));
}

const plural = (word) => `${word.replace(/\s+/g, '\\s*')}(?:s|es)?`;
const DEVICE_WORDS = Object.entries(DEVICES)
    .flatMap(([device, { words }]) => words.map((word) => ({ device, word })))
    .sort((a, b) => b.word.length - a.word.length);
const BRAND_WORDS = [...BRANDS.map((brand) => [brand, brand]), ...Object.entries(BRAND_ALIASES)]
    .sort(([a], [b]) => b.length - a.length);

const AUDIENCE = [
    ['women', /\b(women|womens|woman|ladies|lady|ladkiyon|ladki|aurat|auraton|mahila|mahilaon)\b/],
    ['men', /\b(men|mens|man|gents|ladko|ladkon|ladke|mardon|aadmi)\b/],
    ['baby', /\b(baby|babies|infant|newborn)\b/],
    ['boys', /\bboys?\b/], ['girls', /\bgirls?\b/], ['kids', /\b(kids?|children|bachche|bachchon|bacche|bacchon)\b/],
];

const TAGS = {
    gaming: 'gaming', gamer: 'gaming', budget: 'budget', sasta: 'budget', sasti: 'budget', cheap: 'budget', affordable: 'budget',
    flagship: 'flagship', premium: 'flagship', portable: 'portable', office: 'office', desert: 'desert',
};

// -> an intent (see emptyIntent). `rest` has the words that were not understood.
export function parseRules(text) {
    const clean = normalise(text);
    // Code instead of words: nothing to search for
    const state = { text: /[{}$]/.test(String(text ?? '')) ? ' ' : ` ${clean} ` };
    const intent = { ...emptyIntent(), source: 'rules' };

    const accessory = ACCESSORY.test(clean.replace(/fast charging/g, '').replace(/ with .*$/, ''));    // "phone with good speakers" is a phone
    if (!accessory) {
        for (const [line, { device, brand, word }] of Object.entries(LINES)) {
            // "power bank for iphone" is not about the iphone
            if (!new RegExp(`(?<!\\bfor )\\b${line}s?\\b`).test(state.text)) continue;
            intent.device = device;
            intent.brand = brand;
            intent.line = line;
            if (word) intent.words.push(line);
            state.text = state.text.replace(new RegExp(`\\b${line}s?\\b`, 'g'), ' ');
            break;
        }
        for (const { device, word } of DEVICE_WORDS) {
            const pattern = new RegExp(`(?<![\\w-])${plural(word)}(?![\\w-])`, 'g');
            if (!pattern.test(state.text)) continue;
            // "galaxy tab" is a tablet; "galaxy phone" stays a phone
            if (!intent.device || word !== 'phone') intent.device = device;
            state.text = state.text.replace(pattern, ' ');
        }
    }

    intent.audience = AUDIENCE.find(([, pattern]) => pattern.test(clean.replace(/'/g, '')))?.[0] ?? null;
    intent.price = readPrice(state);
    intent.specs = readSpecs(state, intent.device);
    if (/\b(cheapest|lowest|sabse sast[aei]|low to high)\b/.test(clean)) intent.sort = 'price_low';
    else if (/\b(highest discount|biggest discount|best deals?|most discount)\b/.test(clean)) intent.sort = 'discount';
    state.text = state.text.replace(/\b(cheapest|lowest|highest|biggest|most|low to high)\b/g, ' ');

    for (const [word, brand] of BRAND_WORDS) {
        const pattern = new RegExp(`(?<![\\w-])${word.replace(' ', '\\s+')}(?![\\w-])`, 'g');
        if (!pattern.test(state.text)) continue;
        // "nothing" and "orient" are words too: only a brand next to a device
        if (['nothing', 'orient', 'apple', 'honor'].includes(brand) && !intent.device) continue;
        intent.brand ??= brand;
        state.text = state.text.replace(pattern, ' ');
    }

    const rest = [];
    for (const word of state.text.split(/\s+/)) {
        const bare = word.replace(/^[.\-+"<>]+|[.\-"<>]+$/g, '');
        if (!bare) continue;
        if (intent.device && TAGS[bare]) intent.tag ??= TAGS[bare];
        else if (!FILLER.has(bare)) rest.push(bare);
    }
    // "phone 15000": a price. Model numbers are shorter.
    if (intent.device && !intent.price.max && !intent.price.min) {
        const i = rest.findIndex((word) => /^\d{4,6}$/.test(word) && Number(word) >= 3000);
        if (i >= 0) intent.price.max = Number(rest.splice(i, 1)[0]);
    }
    intent.words.push(...rest);
    intent.rest = rest;
    // For anything else, what is left over is the product. Only a brand or small talk: there is none.
    if (!intent.device) intent.product = !rest.length ? null : withoutNoise(clean, intent.price) || null;
    return intent;
}

// The search text without prices and small talk, for a search in titles or on Amazon
function withoutNoise(clean, price) {
    const state = { text: ` ${clean} ` };
    if (Object.keys(price).length) readPrice(state);
    const noise = new Set([...FILLER].filter((word) => !/^(smart|android|led|battery|camera|display|screen|storage|inverter|split|for)$/.test(word)));
    return state.text.split(/\s+/).filter((word) => /[\p{L}\p{N}]/u.test(word) && !noise.has(word)).join(' ').replace(/^for | for$/g, '').trim();
}

export const emptyIntent = () => ({
    kind: 'shop',       // 'shop' | 'vague' | 'nonsense'
    device: null,       // a key of DEVICES
    product: null,      // what is searched for, when it isn't a device: "washing machine"
    synonyms: [],       // other names for it in product titles
    exclude: [],        // words that mean another product: "cleaner", "cover"
    audience: null,     // 'men' | 'women' | 'boys' | 'girls' | 'kids' | 'baby'
    brand: null,
    line: null,         // a key of LINES: the device and brand are certain
    words: [],          // a model name, such as ["galaxy", "s24"]
    price: {},          // { min, max } in rupees
    specs: {},          // ram, storage, battery, inch, ton, star, litre, watt, fiveG, resolution, panel
    tag: null,          // 'gaming' | 'budget' | 'flagship' | 'portable' | 'office' | 'desert'
    sort: 'relevance',  // 'relevance' | 'price_low' | 'price_high' | 'discount'
    ideas: [],          // searches to suggest, for a vague one
    reply: null,        // what Medha says, if not 'shop'
    rest: [],
});
