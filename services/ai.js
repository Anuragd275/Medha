// Asks the language model what a search means. A second model helps out if the first one
// fails or is slow. null if neither answers: the rules take over then.

import { z } from 'zod';
import { MEDHA_PROMPT } from '../prompt/medhaPrompt.js';
import { DEVICES } from './devices.js';
import { emptyIntent } from './rules.js';

const word = z.string().trim().toLowerCase().max(60);
const orNull = (schema) => schema.nullish().catch(null);
const list = (max) => z.array(word).catch([]).transform((items) => items.filter(Boolean).slice(0, max));
const amount = orNull(z.coerce.number().positive().max(10_000_000));

// Anything odd in one field leaves only that field out
const ANSWER = z.object({
    kind: z.enum(['shop', 'vague', 'nonsense']),
    device: orNull(z.enum(Object.keys(DEVICES))),
    product: orNull(word),
    synonyms: list(4),
    exclude: list(6),
    audience: orNull(z.enum(['men', 'women', 'boys', 'girls', 'kids', 'baby'])),
    brand: orNull(word),
    words: list(5),
    min_price: amount, max_price: amount,
    ram_gb: amount, storage_gb: amount, battery_mah: amount, screen_inch: amount, ton: amount, litre: amount, watt: amount,
    five_g: orNull(z.boolean()),
    tag: orNull(z.enum(['gaming', 'budget', 'flagship', 'portable', 'office', 'desert'])),
    sort: z.enum(['relevance', 'price_low', 'price_high', 'discount']).catch('relevance'),
    ideas: list(4),
    reply: orNull(z.string().trim().max(300)),
});

const text = { type: 'STRING', nullable: true };
const number = { type: 'NUMBER', nullable: true };
const texts = { type: 'ARRAY', items: { type: 'STRING' } };
const SCHEMA = {
    type: 'OBJECT',
    properties: {
        kind: { type: 'STRING', enum: ['shop', 'vague', 'nonsense'] },
        device: { ...text, enum: Object.keys(DEVICES) },
        product: text, synonyms: texts, exclude: texts, audience: text, brand: text, words: texts,
        min_price: number, max_price: number, ram_gb: number, storage_gb: number, battery_mah: number,
        screen_inch: number, ton: number, litre: number, watt: number,
        five_g: { type: 'BOOLEAN', nullable: true },
        tag: text, sort: text, ideas: texts, reply: text,
    },
    required: ['kind'],
};

export function toIntent(answer) {
    const a = ANSWER.parse(answer);
    const given = (fields) => Object.fromEntries(Object.entries(fields).filter(([, value]) => value));
    return {
        ...emptyIntent(),
        source: 'ai',
        kind: a.kind,
        device: a.device ?? null,
        product: a.device ? null : a.product || null,
        synonyms: a.synonyms, exclude: a.exclude, audience: a.audience ?? null,
        brand: a.brand || null,
        // Words of the product itself are no extra condition
        words: a.words.filter((item) => !` ${[a.product, ...a.synonyms].join(' ')} `.includes(` ${item} `)),
        price: given({ min: a.min_price, max: a.max_price }),
        specs: given({
            ram: a.ram_gb, storage: a.storage_gb, battery: a.battery_mah, inch: a.screen_inch, ton: a.ton,
            litre: a.litre, watt: a.watt, fiveG: a.five_g,
        }),
        tag: a.device ? a.tag ?? null : null,
        sort: a.sort,
        ideas: a.kind === 'vague' ? a.ideas : [],
        reply: a.kind === 'shop' ? null : a.reply ?? null,
    };
}

// generate(model, prompt, text, schema, signal) -> the model's answer as text.
// The second model starts when the first fails, or has not answered after `headStart` ms.
// Whichever answers first counts. null if there is no answer within `timeout` ms.
export function createReader({ generate, models, headStart = 2000, timeout = 5000, log = console }) {
    const names = models.filter(Boolean);
    return (search) => new Promise((resolve) => {
        const controller = new AbortController();
        let running = 0, next = 0, done = false;
        const timers = [];
        const finish = (intent) => {
            if (done) return;
            done = true;
            timers.forEach(clearTimeout);
            resolve(intent);
            controller.abort();
        };
        const start = async () => {
            if (done || next >= names.length) return;
            const model = names[next++];
            running += 1;
            timers.push(setTimeout(start, headStart));
            try {
                finish(toIntent(JSON.parse(await generate(model, MEDHA_PROMPT, search, SCHEMA, controller.signal))));
            } catch (error) {
                running -= 1;
                if (done) return;
                log.warn(`${model} failed: ${String(error.message).slice(0, 200)}`);
                if (next < names.length) start();
                else if (!running) finish(null);
            }
        };
        if (!names.length) return resolve(null);
        timers.push(setTimeout(() => {
            if (!done) log.warn(`no model answered in ${timeout} ms`);
            finish(null);
        }, timeout));
        start();
    });
}

export const geminiGenerate = (client) => async (model, prompt, search, schema, abortSignal) => {
    const response = await client.models.generateContent({
        model,
        contents: `Search: ${search}`,
        config: {
            systemInstruction: prompt,
            responseMimeType: 'application/json',
            responseSchema: schema,
            temperature: 0.1,
            maxOutputTokens: 600,
            abortSignal,
        },
    });
    return response.text;
};
