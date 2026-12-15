import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanFilter, cleanKeyword, specPattern } from './searchFilter.js';

const matches = (value, text) => {
    const { $regex, $options } = specPattern(value);
    return new RegExp($regex, $options).test(text);
};

test('words for the product type are not searched in titles', () => {
    for (const word of ['phone', 'phones', 'mobile', 'smartphones', 'best phones under', '8gb ram smartphone', '20000mah power bank']) {
        assert.equal(cleanKeyword(word), null, word);
    }
});

test('brand is not searched twice, model names are kept', () => {
    assert.equal(cleanKeyword('realme', { brand: { $regex: 'realme' } }), null);
    assert.equal(cleanKeyword('Samsung 5G mobile', { brand: 'Samsung' }), null);
    assert.equal(cleanKeyword('Samsung Galaxy M35 5G', { brand: 'Samsung' }), 'galaxy m35');
    assert.equal(cleanKeyword('iPhone 15'), 'iphone 15');
    assert.equal(cleanKeyword('realme phones'), 'realme');
    assert.equal(cleanKeyword(null), null);
});

test('specs match with or without a space, but not inside a larger number', () => {
    assert.ok(matches('8 GB', '8GB') && matches('8GB', '8 GB'));
    assert.ok(!matches('8 GB', '128GB') && !matches('6GB', '16 GB'));
    assert.ok(matches('20000 mAh', '20000 Mah'));
    assert.ok(matches('5G', 'Dual SIM: 5G & 5G') && !matches('5G', '4G'));
    assert.ok(matches('USB-C', '\tUSB Type C') && !matches('USB-C', 'Micro USB'));
    assert.ok(matches('20 Watts', '20W'));
});

test('misnamed specs go to the right field', () => {
    assert.ok(cleanFilter({ NETWORK_SUPPORT: '5G' }, 'mobile').$and[0]['specs.NETWORK_SUPPORT']);
    assert.ok(cleanFilter({ 'specs.OUTPUT POWER': '20 Watts' }, 'powerbank').$and[0]['specs.OUTPUT']);
});

test('prices are left alone and brands ignore case', () => {
    const filter = cleanFilter({ deal_price: { $lte: 15000 }, brand: 'realme' }, 'mobile');
    assert.deepEqual(filter.deal_price, { $lte: 15000 });
    assert.ok(new RegExp(filter.brand.$regex, filter.brand.$options).test('Realme'));
    assert.equal(filter.$and, undefined);
});

test('spec ranges compare numbers, not text', () => {
    const [, range] = cleanFilter({ 'specs.BATTERY': { $gte: '5000 mAh' } }, 'mobile').$and;
    assert.equal(range.$expr.$gte[1], 5000);
});

test('operators that can run code are removed, also when nested', () => {
    const filter = cleanFilter({
        $where: 'sleep(1)', $expr: { $function: {} },
        $or: [{ $where: '1' }, { brand: 'POCO' }], deal_price: { $lte: 100, $where: 'x' },
    }, 'mobile');
    assert.ok(!JSON.stringify(filter).includes('$where') && !JSON.stringify(filter).includes('$function'));
    assert.equal(filter.$and[0].$or.length, 1);
});

test('unusable filters become empty', () => {
    assert.deepEqual(cleanFilter(null, 'mobile'), {});
    assert.deepEqual(cleanFilter([], 'mobile'), {});
});
