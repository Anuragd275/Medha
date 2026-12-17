import test from 'node:test';
import assert from 'node:assert/strict';
import { createReader, toIntent } from './ai.js';
import { isAbout, matchesSpecs, matchesWords, withoutRepeats } from './match.js';
import { createMedha } from './medhaService.js';
import { emptyIntent } from './rules.js';
import { amazonKeywords, createAmazonSource, createDeviceSource } from './sources.js';
import { createStore } from './store.js';

const quiet = { warn() {}, error() {} };
const product = (title, deal_price, extra = {}) => ({ asin: title, title, deal_price, mrp: deal_price, discount: 0, available: true, specs: {}, ...extra });
const PHONES = [
    product('realme P4 5G (Blue, 8GB RAM, 128GB)', 15999, { brand: 'realme', specs: { RAM: '8GB', ROM: '128GB', BATTERY: '7000mAh', NETWORK_SUPPORT: '5G' } }),
    product('realme C71 (4GB, 64GB)', 8999, { brand: 'realme', specs: { RAM: '4 GB', ROM: '64 GB', BATTERY: '6300 mAh' } }),
    product('Samsung Galaxy M36 5G (6GB RAM, 128GB)', 18999, { brand: 'Samsung', specs: { RAM: '6GB', ROM: '128GB', BATTERY: '5000mAh' } }),
    product('Samsung Galaxy S24 FE 5G (8GB, 256GB)', 39999, { brand: 'samsung', specs: { RAM: '8GB', ROM: '256GB', BATTERY: '4700mAh' } }),
    product('Apple iPhone 17 (256 GB)', 82900, { brand: 'apple', specs: { ROM: '256GB' } }),
    product('Apple iPhone 17e (256 GB)', 64900, { brand: 'apple', specs: { ROM: '256GB' } }),
    product('POCO C85 (4GB RAM, 64GB)', 9499, { brand: 'poco', specs: { RAM: '4GB', ROM: '64GB', BATTERY: '6000mAh' } }),
    product('vivo T5 Lite 5G (6GB RAM, 128GB)', 16999, { brand: 'vivo', specs: { RAM: '6GB', ROM: '128GB', BATTERY: '6500mAh' } }),
];

// A Medha with made-up sources. `used` counts how often each was asked.
function medha({ ai = null, deals = [], amazon = [], phones = PHONES, aiDailyLimit = 100, ...over } = {}) {
    const used = { ai: 0, deals: 0, amazon: 0 };
    const call = (name, value) => async (intent) => {
        used[name] += 1;
        if (value instanceof Error) throw value;
        return typeof value === 'function' ? value(intent) : value;
    };
    const search = createMedha({
        devices: async () => { if (phones instanceof Error) throw phones; return phones; },
        deals: call('deals', deals), amazon: call('amazon', amazon), readWithAi: call('ai', ai),
        store: createStore({ createIndex: async () => {}, findOne: async () => null, updateOne: async () => {}, findOneAndUpdate: async () => null }, { log: quiet }),
        aiDailyLimit, tag: 't', log: quiet, ...over,
    });
    return { search, used };
}
const titles = (answer) => answer.deduplicatedResults.map(({ title }) => title);
const shop = (fields) => ({ ...emptyIntent(), source: 'ai', ...fields });

/* ---------- whole searches ---------- */

test('a simple search needs no model and no Amazon', async () => {
    const { search, used } = medha();
    const answer = await search('phones under 20000');
    assert.equal(answer.deduplicatedResults.length, 5);
    assert.ok(answer.deduplicatedResults.every(({ deal_price }) => deal_price <= 20000));
    assert.equal(answer.deduplicatedResults[0].deal_price > 15000, true);      // the best for that money first
    assert.deepEqual([answer.collection, answer.label, answer.notice], ['mobile', 'Phones', null]);
    assert.deepEqual(used, { ai: 0, deals: 0, amazon: 0 });
});

test('a model that we have is found without the model', async () => {
    const { search, used } = medha();
    assert.deepEqual(titles(await search('iphone 17')), ['Apple iPhone 17 (256 GB)']);     // and not the 17e
    assert.equal(used.ai, 0);
});

test('chips narrow down, and only to something', async () => {
    const { refinement } = await medha().search('phones under 20000');
    assert.ok(refinement.chips.includes('Under 15000') && refinement.chips.includes('8GB RAM'));
    assert.ok(!refinement.chips.includes('Under 25000'));                                  // wider, not narrower
    assert.ok(!refinement.chips.includes('256GB storage'));                                // none under 20000
});

test('nothing fits: the closest ones, with a note', async () => {
    const answer = await medha().search('samsung phone under 10000');
    assert.match(answer.notice, /closest phones/);
    assert.ok(answer.deduplicatedResults.length > 0);
    const cheap = await medha().search('phones under 8000');
    assert.equal(cheap.deduplicatedResults[0].deal_price, 8999);
    assert.match(cheap.notice, /a little above ₹8,000/);
});

test('a phone that we do not have comes from Amazon', async () => {
    const found = product('Nothing Phone (3a) 5G', 24999, { brand: 'Nothing', category: 'Smartphones' });
    const { search, used } = medha({ ai: shop({ device: 'mobile', brand: 'nothing', words: ['3a'] }), amazon: [found] });
    assert.deepEqual(titles(await search('nothing phone 3a')), ['Nothing Phone (3a) 5G']);
    assert.equal(used.amazon, 1);
});

const SHOE = shop({ product: 'running shoe', synonyms: ['sports shoe'], audience: 'men' });
test('other products: recent deals first, then Amazon', async () => {
    const deal = product('Campus Men Running Shoes', 799), listed = product('Puma Mens Running Shoe', 1999);
    const { search, used } = medha({ ai: SHOE, deals: [deal], amazon: [listed] });
    const answer = await search('running shoes for men');
    assert.deepEqual(titles(answer), [deal.title, listed.title]);
    assert.deepEqual([answer.label, answer.collection], ['Running shoe', null]);
    assert.deepEqual(used, { ai: 1, deals: 1, amazon: 1 });

});

test('deals of another kind are left out', async () => {
    const machine = shop({ product: 'washing machine', synonyms: ['washer', 'spinner'] });
    const listed = [11990, 14990, 18990].map((price) => product(`LG Washing Machine ${price}`, price, { category: 'Washing Machines' }));
    const good = product('Whirlpool Washing Machine', 13990, { category: 'Washing Machines' });
    const unknown = product('Haier Washing Machine', 15990), salad = product('Large Salad Spinner', 839);
    const toy = product('Toy Washing Machine', 12000, { category: 'Toys' });
    const cover = product('Washing Machine Fully Automatic Waterproof', 429, { category: 'Washing Machines' });
    const { search } = medha({ ai: machine, amazon: listed, deals: [salad, toy, cover, good, unknown] });
    const found = titles(await search('washing machine'));
    assert.deepEqual(found, [good.title, ...listed.map(({ title }) => title), unknown.title]);
    // Without Amazon, only titles with the product's own name
    assert.deepEqual(titles(await medha({ ai: machine, deals: [salad, good] }).search('washing machine')), [good.title]);
});

test('accessories are left out, unless asked for', async () => {
    const fridges = [13390, 16590, 17990].map((price) => product(`Haier Refrigerator ${price}`, price));
    const cover = product('Refrigerator Top Cover', 280), tiny = product('Refrigerator Magnet Set', 199);
    const fridge = medha({ ai: shop({ product: 'refrigerator' }), amazon: [cover, ...fridges, tiny] });
    assert.deepEqual(titles(await fridge.search('fridge')), fridges.map(({ title }) => title));
    const asked = medha({ ai: shop({ product: 'fridge cover' }), amazon: [cover] });
    assert.deepEqual(titles(await asked.search('fridge cover')), [cover.title]);
});

test('what the model forgets is taken from the rules', async () => {
    let seen;
    const { search } = medha({ ai: shop({ product: 'earbud' }), amazon: (intent) => { seen ??= intent; return []; } });
    await search('boat earbuds for women under 2k');
    assert.deepEqual([seen.brand, seen.audience], ['boat', 'women']);
});

test('a vague search gets ideas, only a brand gets its products', async () => {
    const gift = await medha({ ai: shop({ kind: 'vague', reply: 'What does she like?', ideas: ['perfume for women', 'handbag'] }) }).search('gift for wife');
    assert.deepEqual([gift.refinement_question, gift.quick_chips], ['What does she like?', ['Perfume for women', 'Handbag']]);
    const { search, used } = medha();
    assert.deepEqual((await search('samsung')).quick_chips, ['Samsung phones', 'Samsung laptops', 'Samsung TVs']);
    assert.equal(used.ai, 0);
});

test('a campaign is not a category', async () => {
    const sale = { category: 'July mini event_Sports IBD exclusion' };
    const bat = shop({ product: 'cricket bat', synonyms: ['bat', 'willow bat'] });
    const listed = [329, 899, 1499].map((price) => product(`Slovic Cricket Bat ${price}`, price, sale));
    const good = product('SG Sierra Kashmir Willow Cricket Bat', 1148, sale), racket = product('YAIT Table Tennis Racket | 7 Ply Wood Bat', 498, sale);
    const found = titles(await medha({ ai: bat, amazon: listed, deals: [racket, good] }).search('cricket bat'));
    assert.deepEqual(found, [...listed.map(({ title }) => title), good.title]);
});

test('words at the end of a long title do not count', async () => {
    const milk = shop({ product: 'milk' });
    const handle = product('PANCA Universal Detachable Pot Handle for Cookware, Fry Pan, Saucepan, Milk Pan', 699);
    const toffee = product('Parsi Dairy Farm Toffee | Milk-Based Rich Chewy Sweet', 465);
    assert.equal((await medha({ ai: milk, deals: [handle, toffee] }).search('milk')).needs_clarification, true);
});

test('a device given as a product is still a device', async () => {
    assert.equal((await medha({ ai: shop({ product: 'smartphone' }) }).search('phone for my grandmother')).collection, 'mobile');
});

test('code is not searched for', async () => {
    assert.equal((await medha().search('{"$gt": ""}')).needs_clarification, true);
});

test('the same search is understood only once', async () => {
    const { search, used } = medha({ ai: SHOE, amazon: [product('Shoe', 999)] });
    await search('running shoes for men');
    await search('Running  Shoes for MEN');
    assert.equal(used.ai, 1);
});

test('nonsense gets a joke, and no products', async () => {
    const answer = await medha({ ai: shop({ kind: 'nonsense', reply: 'Cute.' }) }).search('drop table users');
    assert.equal(answer.needs_clarification, true);
    assert.equal(answer.refinement_question, 'Cute.');
    assert.ok(answer.quick_chips.length >= 3);
});

/* ---------- when something is down ---------- */

const down = new Error('down');
test('the model is down: the rules go on alone', async () => {
    const { search } = medha({ ai: null, amazon: [product('LG Washing Machine', 14990)] });
    assert.deepEqual(titles(await search('washing machine under 15000')), ['LG Washing Machine']);
    assert.equal((await search('samsung phone with nice speakers please')).collection, 'mobile');
});
test('the daily limit of the model is kept', async () => {
    const { search, used } = medha({ ai: SHOE, aiDailyLimit: 1, amazon: [product('Shoe', 1)] });
    await search('running shoes'), await search('walking shoes'), await search('canvas shoes');
    assert.equal(used.ai, 1);
});
test('everything is down: a friendly answer with a way on', async () => {
    const answer = await medha({ ai: null, deals: down, amazon: down, phones: down }).search('phones under 20000');
    assert.equal(answer.needs_clarification, true);
    assert.equal(answer.more_url, 'https://www.amazon.in/s?k=phones+under+20000&tag=t');
});
test('the database is down: Amazon still answers', async () => {
    const phone = product('realme P4 5G', 15999, { brand: 'realme', category: 'Smartphones' });
    assert.deepEqual(titles(await medha({ phones: down, amazon: [phone] }).search('phones under 20000')), [phone.title]);
});

/* ---------- the parts ---------- */

test('the model may answer anything', () => {
    const intent = toIntent({ kind: 'shop', device: 'spaceship', product: ' Shoe ', synonyms: 'x', exclude: null, words: ['A', 5], max_price: '2000', min_price: -5, sort: 'up', extra: 1 });
    assert.deepEqual([intent.device, intent.product, intent.synonyms, intent.words, intent.price, intent.sort], [null, 'shoe', [], [], { max: 2000 }, 'relevance']);
    assert.throws(() => toIntent({ product: 'x' }));
    assert.deepEqual(toIntent({ kind: 'shop', product: 'phone charger', words: ['phone', 'fast'] }).words, ['fast']);
    assert.equal(toIntent({ kind: 'shop', device: 'mobile', product: 'phone', reply: 'joke' }).reply, null);
});

test('the second model helps out, also when the first is slow', async () => {
    const answer = JSON.stringify({ kind: 'shop', device: null, product: 'saree' });
    const asked = [];
    const read = (first) => createReader({
        models: ['one', 'two'], headStart: 20, timeout: 1000, log: quiet,
        generate: async (model) => { asked.push(model); return model === 'one' ? first() : answer; },
    })('saree');
    assert.equal((await read(() => { throw down; })).product, 'saree');
    assert.equal((await read(() => 'not json')).product, 'saree');
    assert.equal((await read(() => new Promise(() => {}))).product, 'saree');
    assert.deepEqual(asked, ['one', 'two', 'one', 'two', 'one', 'two']);
    // Neither answers in time, and the slow first one still counts if it comes before the second
    assert.equal(await createReader({ models: ['one', 'two'], headStart: 5, timeout: 30, log: quiet, generate: () => new Promise(() => {}) })('x'), null);
    const slow = createReader({
        models: ['one', 'two'], headStart: 5, timeout: 1000, log: quiet,
        generate: (model) => (model === 'two' ? new Promise(() => {}) : new Promise((resolve) => setTimeout(resolve, 30, answer))),
    });
    assert.equal((await slow('saree')).product, 'saree');
    assert.equal(await createReader({ models: ['one', undefined], log: quiet, generate: async () => { throw down; } })('x'), null);
});

test('titles: the product itself, not something for it', () => {
    const wm = shop({ product: 'washing machine', exclude: ['detergent'] });
    const about = (title, intent = wm) => isAbout({ title }, intent);
    assert.ok(about('LG 7 Kg 5 Star Fully Automatic Washing Machine'));
    assert.ok(!about('Dettol Washing Machine Cleaner 250ml'));
    assert.ok(!about('Liquid Detergent for Front Load Washing Machine'));
    assert.ok(!about('Stand for Washing Machine'));
    assert.ok(about("Campus Men's Running Shoes", SHOE) && !about("Campus Women's Running Shoes", SHOE));
    assert.ok(about('Boldfit T-Shirts for Men', shop({ product: 't-shirt' })));
    assert.ok(about('Kanjivaram Silk Sarees', shop({ product: 'saree' })) && !about('Saree Covers for Storage', shop({ product: 'saree' })));
    const milk = shop({ product: 'milk' });
    assert.ok(!about('Electric Milk Frother', milk) && !about('Sauce Pan for Tea, Milk & Coffee', milk) && about('Amul Taaza Milk 1L', milk));
});

test('specs in any spelling', () => {
    const has = (specs, want, title = '') => matchesSpecs({ title, specs }, want);
    assert.ok(has({ RAM: '8 GB' }, { ram: 8 }) && has({ ram: '12GB' }, { ram: 8 }) && !has({ RAM: '4GB' }, { ram: 8 }));
    assert.ok(has({ ROM: '1TB' }, { storage: 512 }) && !has({}, { storage: 128 }));
    assert.ok(has({ SCREEN_SIZE: '43 inches' }, { inch: 43 }) && !has({ SCREEN_SIZE: '55 inch' }, { inch: 43 }));
    assert.ok(has({ CAPACITY: '1.42 Ton' }, { ton: 1.5 }) && has({}, { ton: 1.5 }, 'Lloyd 1.5 Ton 3 Star AC') && !has({ CAPACITY: '1 Ton' }, { ton: 1.5 }));
    assert.ok(has({}, { fiveG: true }, 'vivo T5 5G') && !has({}, { fiveG: true }, 'POCO C71'));
    assert.ok(matchesWords({ title: 'Samsung Galaxy S24 FE' }, ['s24', 'fe']) && !matchesWords({ title: 'Galaxy S24+ x' }, ['s2']));
});

test('one of each model', () => {
    const list = [product('POCO C71 (Blue, 4GB, 64GB)', 6999), product('POCO C71 (Black, 4GB, 64GB)', 6999), product('POCO C71 (Black, 6GB, 128GB)', 7999)];
    assert.equal(withoutRepeats(list).length, 2);
});

test('Amazon: the right request, kept for later, and within the limit', async () => {
    const calls = [];
    const item = (title, extra) => ({ product_id: title, title, image_url: 'i', product_url: 'u', deal_price: 900, availability_type: 'IN_STOCK', category: 'Shoes', ...extra });
    const make = (dailyLimit) => createAmazonSource({
        baseUrl: 'https://api', apiKey: 'k', dailyLimit,
        store: createStore({ createIndex: async () => {}, findOne: async () => null, updateOne: async () => {}, findOneAndUpdate: async () => null }, { log: quiet }),
        fetch: async (url, options) => {
            calls.push([url, options.headers['X-API-Key']]);
            return { ok: true, json: async () => ({ results: [item('A'), item('B', { availability_type: 'OUT_OF_STOCK' }), item('C', { deal_price: 5000 }), item('D', { discount: 99 })] }) };
        },
    });
    const amazon = make(1);
    const intent = { ...SHOE, price: { max: 1000 } };
    assert.deepEqual((await amazon(intent)).map(({ title }) => title), ['A']);
    assert.deepEqual(calls[0], ['https://api/api/v1/search?keywords=running+shoe+for+men&count=10&max_price=1000', 'k']);
    await amazon(intent);
    assert.equal(calls.length, 1);
    assert.deepEqual(await amazon({ ...SHOE, product: 'boot' }), []);                       // over the limit
    assert.equal(calls.length, 1);
    assert.deepEqual(await createAmazonSource({ store: null })(intent), []);                // not set up
    assert.equal(amazonKeywords(shop({ device: 'laptop', brand: 'hp', words: ['i5'], specs: { ram: 16 } })), 'hp i5 laptop 16GB RAM');
});

test('only products that Amazon has confirmed, kept for a few minutes', async () => {
    let docs = [product('A', 1), product('B', 2, { available: undefined }), product('C', 3, { stock_status: 'Currently unavailable.' })];
    let asked = 0, time = 0;
    const db = { collection: () => ({ find: () => ({ limit: () => ({ toArray: async () => { asked += 1; if (!docs) throw down; return docs; } }) }) }) };
    const devices = createDeviceSource(db, { now: () => time });
    const names = async () => (await devices('mobile')).map(({ title }) => title);
    assert.deepEqual(await names(), ['A']);
    await names();
    assert.equal(asked, 1);
    docs = null;                        // the database goes down: the old ones are still good
    time = 10 * 60 * 1000;
    assert.deepEqual(await names(), ['A']);
    const never = { ...db, collection: () => ({ find: () => ({ limit: () => ({ toArray: async () => [product('B', 2, { available: undefined })] }) }) }) };
    assert.equal((await createDeviceSource(never)('mobile')).length, 1);
});

test('saved answers run out, and a broken database does no harm', async () => {
    let time = 1_000_000;
    const broken = { createIndex: async () => { throw down; }, findOne: async () => { throw down; }, updateOne: async () => { throw down; }, findOneAndUpdate: async () => { throw down; } };
    const store = createStore(broken, { now: () => time, log: quiet });
    await store.set('a', 'key', { x: 1 }, 10);
    assert.deepEqual(await store.get('a', 'key'), { x: 1 });
    time += 11_000;
    assert.equal(await store.get('a', 'key'), undefined);
    assert.deepEqual([await store.allow('ai', 2, 60), await store.allow('ai', 2, 60), await store.allow('ai', 2, 60)], [true, true, false]);
    time += 60_000;
    assert.equal(await store.allow('ai', 2, 60), true);
});
