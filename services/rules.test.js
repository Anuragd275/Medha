import test from 'node:test';
import assert from 'node:assert/strict';
import { normalise, parseRules } from './rules.js';

// Only what is given is checked. `rest`: the words not understood, none unless given.
const CASES = {
    // English
    'phones under 20000': { device: 'mobile', price: { max: 20000 } },
    'Best phone under ₹20,000': { device: 'mobile', price: { max: 20000 } },
    'phone below 20k': { device: 'mobile', price: { max: 20000 } },
    'mobile 15000': { device: 'mobile', price: { max: 15000 } },
    'mobiles between 10000 and 15000': { device: 'mobile', price: { min: 10000, max: 15000 } },
    'phones 20-25k': { device: 'mobile', price: { min: 20000, max: 25000 } },
    'phone around 30000': { device: 'mobile', price: { min: 24000, max: 36000 } },
    'phones above 50000': { device: 'mobile', price: { min: 50000 } },
    'samsung 5g phone 8gb ram': { device: 'mobile', brand: 'samsung', specs: { ram: 8, fiveG: true } },
    'redmi phones under 12000': { device: 'mobile', brand: 'redmi', price: { max: 12000 } },
    'mi phone': { device: 'mobile', brand: 'xiaomi' },
    'one plus mobile 256gb': { device: 'mobile', brand: 'oneplus', specs: { storage: 256 } },
    'phone with 6000mah battery': { device: 'mobile', specs: { battery: 6000 } },
    'cheapest 5g smartphone': { device: 'mobile', specs: { fiveG: true }, sort: 'price_low' },
    'flagship phones': { device: 'mobile', tag: 'flagship' },
    'iphone 17': { device: 'mobile', brand: 'apple', words: ['iphone', '17'], rest: ['17'] },
    'samsung galaxy s24 fe': { device: 'mobile', brand: 'samsung', words: ['galaxy', 's24', 'fe'], rest: ['s24', 'fe'] },
    'galaxy tab a11': { device: 'tablet', brand: 'samsung', words: ['galaxy', 'a11'], rest: ['a11'] },
    'nothing phone 3a': { device: 'mobile', brand: 'nothing', words: ['3a'], rest: ['3a'] },
    'gaming laptop under 80000': { device: 'laptop', tag: 'gaming', price: { max: 80000 } },
    'hp laptop i5 16gb ram 512gb ssd': { device: 'laptop', brand: 'hp', specs: { ram: 16, storage: 512 }, words: ['i5'], rest: ['i5'] },
    'laptop under 1 lakh': { device: 'laptop', price: { max: 100000 } },
    'laptop 1tb ssd': { device: 'laptop', specs: { storage: 1024 } },
    'macbook air': { device: 'laptop', brand: 'apple', words: ['macbook', 'air'], rest: ['air'] },
    '43 inch 4k tv': { device: 'tv', specs: { inch: 43, resolution: '4k' } },
    '55" qled smart tv under 50k': { device: 'tv', specs: { inch: 55, panel: 'qled' }, price: { max: 50000 } },
    'sony television': { device: 'tv', brand: 'sony' },
    '1.5 ton ac': { device: 'ac', specs: { ton: 1.5 } },
    '1.5 ton 5 star inverter ac': { device: 'ac', specs: { ton: 1.5, star: 5 } },
    'split ac under 35000': { device: 'ac', price: { max: 35000 } },
    'voltas air conditioner': { device: 'ac', brand: 'voltas' },
    'desert cooler under 10000': { device: 'cooler', price: { max: 10000 } },
    'air cooler 50 litre': { device: 'cooler', specs: { litre: 50 } },
    'ipad': { device: 'tablet', brand: 'apple' },
    'lenovo tablet': { device: 'tablet', brand: 'lenovo' },
    '20000mah power bank': { device: 'powerbank', specs: { battery: 20000 } },
    'power bank 20000': { device: 'powerbank', specs: { battery: 20000 }, price: {} },
    'powerbank under 1000': { device: 'powerbank', price: { max: 1000 } },
    'power bank 10000mah 22.5w': { device: 'powerbank', specs: { battery: 10000, watt: 22.5 } },
    // Hinglish
    '15000 tak ka phone': { device: 'mobile', price: { max: 15000 } },
    '15 hazar tak ka phone': { device: 'mobile', price: { max: 15000 } },
    'mujhe 20000 ke andar accha mobile chahiye': { device: 'mobile', price: { max: 20000 } },
    'sabse sasta laptop': { device: 'laptop', sort: 'price_low' },
    'sasta phone dikhao': { device: 'mobile', tag: 'budget' },
    '10 se 15 hazar ka mobile': { device: 'mobile', price: { min: 10000, max: 15000 } },
    // A tapped chip comes after the first search: the last price counts
    'phones under 20000 Under 15000': { device: 'mobile', price: { max: 15000 } },
    'phones 8GB RAM': { device: 'mobile', specs: { ram: 8 } },
    // Not the device itself
    'iphone 15 cover': { device: null, product: 'iphone 15 cover' },
    'laptop bag under 1000': { device: null, product: 'laptop bag', price: { max: 1000 } },
    'phone charger': { device: null, product: 'phone charger' },
    'ac stabilizer': { device: null },
    'power bank for iphone under 1500': { device: 'powerbank', brand: null, price: { max: 1500 }, rest: ['iphone'] },
    'phone with good speakers': { device: 'mobile', rest: ['speakers'] },
    'phon under 10k': { device: 'mobile', price: { max: 10000 } },
    // Only a brand
    'samsung': { device: null, brand: 'samsung', product: null },
    // Anything else
    'washing machine under 15000': { device: null, product: 'washing machine', price: { max: 15000 } },
    'running shoes for men': { device: null, product: 'running shoes for men', audience: 'men' },
    'saree under 1000': { device: null, product: 'saree', price: { max: 1000 } },
    'apple cider vinegar': { device: null, product: 'apple cider vinegar', brand: null },
    'ladkiyon ke liye sandal': { device: null, audience: 'women' },
    'milk': { device: null, product: 'milk' },
};

for (const [text, expected] of Object.entries(CASES)) {
    test(text, () => {
        const intent = parseRules(text);
        if (expected.device) assert.deepEqual(intent.rest, expected.rest ?? [], 'words left over');
        for (const [key, value] of Object.entries(expected)) {
            if (key !== 'rest') assert.deepEqual(intent[key], value, key);
        }
    });
}

test('numbers are made plain', () => {
    assert.equal(normalise('Rs. 1,29,999/-'), '129999');
    assert.equal(normalise('1.5 lakh'), '150000');
    assert.equal(normalise('43" 4K'), '43" 4k');
});

test('odd input is harmless', () => {
    for (const text of ['', null, undefined, '   ', '<script>', '{"$gt": ""}', 'under', '9'.repeat(500)]) {
        assert.equal(parseRules(text).kind, 'shop');
    }
});
