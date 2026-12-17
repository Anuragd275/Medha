import { MongoClient } from 'mongodb';

// Connects with the first query, so Medha also starts (and searches Amazon) while the
// database is down, and then gives up on it quickly.
const client = new MongoClient(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 4000 });

export const db = client.db(process.env.DB_NAME);
// Written by the deals pipeline (BuySmart-Deals-Updater)
export const pipeline = client.db(process.env.PIPELINE_DB || 'buysmart');
