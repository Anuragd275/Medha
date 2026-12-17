import 'dotenv/config';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';
import { db, pipeline } from './db/db.js';
import { createRoutes } from './routes/routes.js';
import { createReader, geminiGenerate } from './services/ai.js';
import { createMedha } from './services/medhaService.js';
import { createAmazonSource, createDealSource, createDeviceSource } from './services/sources.js';
import { createStore } from './services/store.js';

const env = process.env;
const store = createStore(pipeline.collection('medha_store'));
const search = createMedha({
    store,
    devices: createDeviceSource(db),
    deals: createDealSource(pipeline.collection('deals_collection_master')),
    amazon: createAmazonSource({
        store,
        baseUrl: env.PRODUCT_API_BASE_URL || 'https://product-lookup-api.vercel.app',
        apiKey: env.PRODUCT_API_KEY,
        dailyLimit: Number(env.AMAZON_DAILY_LIMIT) || 500,
    }),
    readWithAi: createReader({
        generate: geminiGenerate(new GoogleGenAI({ apiKey: env.GEMINI_API_KEY })),
        models: [env.PRIMARY_MODEL, env.SECONDARY_MODEL],
    }),
    aiDailyLimit: Number(env.AI_DAILY_LIMIT) || 1000,
    tag: env.AFFILIATE_TAG || 'buy-smart-21',
});
if (!env.PRODUCT_API_KEY) console.warn('PRODUCT_API_KEY is not set: no Amazon search');

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();

app.set('view engine', 'pug');
app.set('views', path.join(__dirname, 'views'));

app.use(express.json());
app.use(createRoutes({ search, store }));

const PORT = env.PORT || 3000;
app.listen(PORT, () => console.log(`Server is running on port ${PORT}`));

