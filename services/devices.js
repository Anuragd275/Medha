// The kinds of device that have their own collection, kept fresh by the deals pipeline
// (dealpipe/catalogue.py in BuySmart-Deals-Updater). Adding a collection there and an
// entry here is all it takes to support another one.

export const DEVICES = {
    mobile: {
        label: 'Phones',
        words: ['phone', 'mobile', 'smartphone', 'smart phone', 'mobile phone', 'cell phone', 'cellphone', 'handset', 'fon', 'phon', 'fone', 'mobil', 'moble'],
        amazon: /smart\s?phone/i,
        keywords: 'smartphone',
        budget: 15000,
        flagship: 40000,
        chips: ['Under 15000', 'Under 25000', '8GB RAM', '256GB storage', '5G', '6000mAh battery'],
    },
    laptop: {
        label: 'Laptops',
        words: ['laptop', 'leptop', 'chromebook'],
        amazon: /laptop|chromebook/i,
        keywords: 'laptop',
        budget: 40000,
        flagship: 100000,
        chips: ['Under 50000', 'Under 80000', '16GB RAM', '512GB SSD', 'Gaming'],
    },
    tv: {
        label: 'TVs',
        words: ['tv', 'television', 'smart tv', 'led tv', 'smart television'],
        amazon: /television|\btvs?\b/i,
        keywords: 'smart TV',
        budget: 20000,
        flagship: 80000,
        chips: ['Under 20000', 'Under 40000', '43 inch', '55 inch', '4K', 'QLED'],
    },
    ac: {
        label: 'ACs',
        words: ['ac', 'air conditioner', 'split ac', 'window ac', 'inverter ac'],
        amazon: /air conditioner/i,
        keywords: 'split AC',
        budget: 32000,
        chips: ['Under 35000', '1 ton', '1.5 ton', '5 star'],
    },
    cooler: {
        label: 'Coolers',
        words: ['cooler', 'air cooler', 'room cooler', 'desert cooler'],
        amazon: /cooler|desert|portable|tower|personal/i,
        keywords: 'air cooler',
        budget: 8000,
        chips: ['Under 6000', 'Under 10000', 'Desert', 'Portable'],
    },
    tablet: {
        label: 'Tablets',
        words: ['tablet', 'tab'],
        amazon: /^tablets?$/i,
        keywords: 'tablet',
        budget: 18000,
        flagship: 40000,
        chips: ['Under 20000', 'Under 35000', '8GB RAM', '256GB storage'],
    },
    powerbank: {
        label: 'Power banks',
        words: ['power bank', 'powerbank', 'pawer bank'],
        amazon: /power\s?bank/i,
        keywords: 'power bank',
        budget: 1200,
        chips: ['Under 1000', 'Under 2000', '10000mAh', '20000mAh', '22.5W'],
    },
};

// Names that give away the device, and the brand too. `word`: also part of the model name.
export const LINES = {
    iphone: { device: 'mobile', brand: 'apple', word: true },
    galaxy: { device: 'mobile', brand: 'samsung', word: true },
    redmi: { device: 'mobile', brand: 'redmi' },
    narzo: { device: 'mobile', brand: 'realme', word: true },
    poco: { device: 'mobile', brand: 'poco' },
    iqoo: { device: 'mobile', brand: 'iqoo' },
    pixel: { device: 'mobile', brand: 'google', word: true },
    nord: { device: 'mobile', brand: 'oneplus', word: true },
    macbook: { device: 'laptop', brand: 'apple', word: true },
    thinkpad: { device: 'laptop', brand: 'lenovo', word: true },
    ideapad: { device: 'laptop', brand: 'lenovo', word: true },
    vivobook: { device: 'laptop', brand: 'asus', word: true },
    ipad: { device: 'tablet', brand: 'apple', word: true },
    bravia: { device: 'tv', brand: 'sony', word: true },
};

export const BRANDS = [
    'apple', 'samsung', 'realme', 'xiaomi', 'redmi', 'poco', 'oneplus', 'vivo', 'oppo', 'motorola', 'nothing', 'iqoo',
    'google', 'lava', 'infinix', 'tecno', 'honor', 'nokia', 'hp', 'dell', 'lenovo', 'asus', 'acer', 'msi', 'lg', 'sony',
    'tcl', 'vu', 'hisense', 'daikin', 'voltas', 'hitachi', 'blue star', 'godrej', 'carrier', 'lloyd', 'panasonic',
    'whirlpool', 'symphony', 'bajaj', 'havells', 'kenstar', 'crompton', 'livpure', 'orient', 'usha', 'ambrane', 'urbn',
    'boat', 'portronics', 'anker', 'philips',
];
export const BRAND_ALIASES = { mi: 'xiaomi', moto: 'motorola', 'one plus': 'oneplus', oneplus: 'oneplus', 'real me': 'realme', bluestar: 'blue star' };

// With one of these the search is for something that goes with a device, not for the device
export const ACCESSORY =
    /\b(covers?|cases?|chargers?|charging cable|cables?|stands?|holders?|screen guards?|tempered|glass|protectors?|bags?|backpacks?|sleeves?|skins?|cooling pads?|remotes?|mounts?|wall mount|adapters?|adaptors?|stabili[sz]ers?|stylus|keyboards?|mouse|earphones?|earbuds?|headphones?|speakers?|lens|tripods?|gimbals?|pads?|pumps?|trolleys?|photo frames?|repair|service|servicing|installation)\b/i;
