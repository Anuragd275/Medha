// Cleans up the search plan written by the language model before it reaches MongoDB.
//
// The model is told the rules in prompt/medhaPrompt.js but does not always follow them,
// and specs are stored in mixed formats ("8GB", "8 GB"), so exact matches miss products.

// How the model may name a spec -> the field's real name
const SPEC_FIELDS = {
    mobile: {
        RAM: 'RAM', ROM: 'ROM', BATTERY: 'BATTERY', PROCESSOR: 'PROCESSOR', NETWORK_SUPPORT: 'NETWORK_SUPPORT',
    },
    powerbank: {
        BATTERY: 'BATTERY', 'CONNECTOR TYPE': 'CONNECTOR TYPE', 'NUMBER OF PORTS': 'NUMBER OF PORTS',
        'OUTPUT POWER': 'OUTPUT', OUTPUT: 'OUTPUT',
    },
};

// Says what kind of product it is, or how good or cheap. Titles rarely contain these.
const GENERIC_WORDS = new Set((
    'phone phones smartphone smartphones mobile mobiles cell cellphone handset handsets device devices ' +
    'power bank banks powerbank powerbanks charger chargers portable battery batteries ' +
    'best top good great cheap cheapest budget affordable latest new popular rated flagship premium value money ' +
    'under below above over within between upto less more than around price priced range rs inr rupees ' +
    'with without for in of the a an and or to from by me show find buy need want i ' +
    'ram rom storage memory network support camera display screen fast charging processor'
).split(' '));
const SPEC_WORD = /^\d+(\.\d+)?(gb|tb|mah|w|watts?|g|k)$/;
const UNIT_WORD = /^(gb|tb|mah|w|watts?)$/;

const ALLOWED_OPERATORS = new Set([
    '$and', '$or', '$nor', '$not', '$eq', '$ne', '$gt', '$gte', '$lt', '$lte', '$in', '$nin', '$regex', '$options', '$exists',
]);
const RANGES = ['$gt', '$gte', '$lt', '$lte'];

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const escapeRegex = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// "8 GB" matches 8GB and 8 GB, but not 128GB
export function specPattern(value) {
    const text = String(value).trim();
    if (/^(usb[\s-]*)?(type[\s-]*)?c$/i.test(text)) return { $regex: 'type[\\s-]*c', $options: 'i' };
    const parts = text.match(/\d+(?:\.\d+)?|[a-z]+/gi) ?? [];
    // The stored unit can be shortened: "20 Watts" is also written "20W"
    const pattern = parts.map((part) => (/^watts?$/i.test(part) ? 'w' : escapeRegex(part))).join('[\\s-]*');
    return { $regex: `${/^\d/.test(pattern) ? '(?<!\\d)' : ''}${pattern}`, $options: 'i' };
}

// The first number in a spec such as "5000 mAh", compared as a number
const specRange = (field, operator, value) => ({
    [operator]: [
        {
            $convert: {
                input: { $getField: { field: 'match', input: { $regexFind: { input: { $toString: `$specs.${field}` }, regex: '\\d+' } } } },
                to: 'double', onError: null, onNull: null,
            },
        },
        Number(String(value).match(/\d+(\.\d+)?/)[0]),
    ],
});

// Conditions for one spec, as a list to be combined with $and
function specConditions(field, condition) {
    const path = `specs.${field}`;
    if (typeof condition === 'string') return condition.trim() ? [{ [path]: specPattern(condition) }] : [];
    if (!isObject(condition)) return [{ [path]: condition }];

    const list = [];
    for (const [operator, value] of Object.entries(condition)) {
        if (RANGES.includes(operator) && typeof value === 'number' && field === 'NUMBER OF PORTS') {
            list.push({ [path]: { [operator]: value } });
        } else if (RANGES.includes(operator) && /\d/.test(String(value))) {
            const hasNumber = { [path]: { $regex: '\\d' } };   // skips products that don't list it
            list.push(hasNumber, { $expr: specRange(field, operator, value) });
        } else if (operator === '$eq') {
            list.push(...specConditions(field, value));
        } else if (operator === '$in' && Array.isArray(value)) {
            const any = value.flatMap((item) => specConditions(field, item));
            if (any.length) list.push({ $or: any });
        } else if (operator === '$regex' && /^[\w\s.-]+$/.test(String(value))) {
            list.push({ [path]: specPattern(value) });
        } else if (operator === '$regex') {
            list.push({ [path]: { $regex: String(value), $options: 'i' } });
        } else if (operator === '$ne' || operator === '$exists') {
            list.push({ [path]: { [operator]: value } });
        }
    }
    return list;
}

const brandCondition = (value) =>
    typeof value === 'string' ? { $regex: `^\\s*${escapeRegex(value.trim())}\\s*$`, $options: 'i' } : value;

// Removes operators that could run code or read other collections
function withoutUnsafe(value) {
    if (Array.isArray(value)) return value.map(withoutUnsafe);
    if (!isObject(value)) return value;
    return Object.fromEntries(
        Object.entries(value)
            .filter(([key]) => !key.startsWith('$') || ALLOWED_OPERATORS.has(key))
            .map(([key, inner]) => [key, withoutUnsafe(inner)])
    );
}

export function cleanFilter(filter, collection) {
    const fields = SPEC_FIELDS[collection] ?? {};
    const result = {};
    const and = [];

    for (const [key, value] of Object.entries(withoutUnsafe(isObject(filter) ? filter : {}))) {
        const spec = fields[key.replace(/^specs\./, '').toUpperCase()];
        if (['$and', '$or', '$nor'].includes(key)) {
            const inner = (Array.isArray(value) ? value : []).map((item) => cleanFilter(item, collection))
                .filter((item) => Object.keys(item).length);
            if (inner.length) and.push({ [key]: inner });
        } else if (spec) {
            and.push(...specConditions(spec, value));
        } else if (key === 'brand') {
            result.brand = brandCondition(value);
        } else if (value !== null) {
            result[key] = value;
        }
    }
    if (and.length) result.$and = and;
    return result;
}

// Keeps only the words worth looking for in titles, such as a model name.
// Returns null when the filter already says everything.
export function cleanKeyword(keyword, filter = {}) {
    if (typeof keyword !== 'string') return null;
    const brand = JSON.stringify(filter?.brand ?? '').toLowerCase();
    const words = keyword.toLowerCase().replace(/[^\p{L}\p{N}.+\s]/gu, ' ').split(/\s+/).filter(Boolean);
    const kept = words.filter((word, i) =>
        !GENERIC_WORDS.has(word)
        && !SPEC_WORD.test(word)
        && !UNIT_WORD.test(word)
        && !(/^\d+$/.test(word) && UNIT_WORD.test(words[i + 1] ?? ''))      // the 8 in "8 gb"
        && !(word.length > 1 && brand.includes(word)));
    return kept.join(' ') || null;
}
