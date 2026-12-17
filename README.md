# मेधा | Medha

## What it is?

Medha is the search of the BuySmart app. It understands what people type, in English, Hindi or Hinglish, and finds products of any kind.

## How a search works

1. **Understand it.** Simple rules (`services/rules.js`) read most device searches at once: "15 hazar tak ka phone". Anything else goes to the language model (`services/ai.js`, `prompt/medhaPrompt.js`), which only fills in a form: product, brand, budget, specs. It writes no database queries and says nothing about products.
2. **Find products** (`services/sources.js`).
   * Phones, laptops, TVs, ACs, coolers, tablets and power banks: the device collections, kept fresh by the deals pipeline. Amazon's search helps out when there are fewer than 4.
   * Everything else: recent deals with checked prices, together with Amazon's search. Deals found by their title are compared with the category and price of Amazon's results, so that "washing machine" doesn't find cleaners (`services/match.js`).
3. **Nothing fits?** The least important wishes are dropped one by one, with a `notice` that says so.

## When something fails

| Problem | What happens |
|---|---|
| The first model fails, or takes over 2 seconds | The second one is asked as well; the first answer counts |
| No model answers within 5 seconds, or the daily limit is reached | The rules' best guess is used |
| Amazon's search fails, or its daily limit is reached | Deals and devices only |
| The database is down | Amazon's search only |
| Nothing at all | Suggestions, and a link to Amazon's results (`more_url`) |

What a search means is saved for 30 days and Amazon's results for 6 hours, in `buysmart.medha_store`. Keys are hashes of the text, and documents delete themselves. Each address can make 30 searches a minute.

## Settings

| Variable | Default | |
|---|---|---|
| `MONGODB_URI`, `DB_NAME` | | The legacy database with the device collections |
| `PIPELINE_DB` | `buysmart` | The deals pipeline's database |
| `GEMINI_API_KEY`, `PRIMARY_MODEL`, `SECONDARY_MODEL` | | The language models |
| `PRODUCT_API_KEY` | | Key of the product lookup service. **Without it there is no Amazon search** |
| `PRODUCT_API_BASE_URL` | `https://product-lookup-api.vercel.app` | |
| `AI_DAILY_LIMIT`, `AMAZON_DAILY_LIMIT` | `1000`, `500` | Requests a day |
| `AFFILIATE_TAG` | `buy-smart-21` | For the links to Amazon's results |

## Tests

`npm test` needs no network or database. `node test/searches.mjs http://127.0.0.1:3000` runs 64 real searches against a running Medha, with the real model and Amazon's search.

## Answer

`GET /api/search?q=&page=` gives `deduplicatedResults` (up to 20), `label`, `collection` (devices only), `notice`, `more_url` and `refinement.chips`. If there is nothing to show, `needs_clarification` is true, with `refinement_question` and `quick_chips`.

---

![High Level Overview](Images/HighLevelOverview.png)

---

## Tech Stack

![Node.js](https://img.shields.io/badge/-Node.js-000?style=for-the-badge&logo=node.js)
![MongoDB](https://img.shields.io/badge/-MongoDB-000?style=for-the-badge&logo=mongodb)
![ExpressJS](https://img.shields.io/badge/-Express-000?style=for-the-badge&logo=express)
![Vercel](https://img.shields.io/badge/-Vercel-000?style=for-the-badge&logo=vercel)
