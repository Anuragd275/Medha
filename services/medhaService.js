import { parseQueryWithMedha } from '../middleware/geminiCaller.js';
import { cleanFilter, cleanKeyword } from './searchFilter.js';

const COLLECTIONS = ['mobile', 'powerbank'];

function deduplicateModels(products) {
    const seenModels = new Set();

    return products.filter((item) => {
        // Strip common color variants and brackets to extract base model
        const simplifiedTitle = String(item.title ?? '')
            .replace(/\(.*?\)/g, '') // strip brackets like (Ice Silver, 8GB...)
            .replace(/\|.*$/g, '')   // strip marketing taglines after "|"
            .trim()
            .toLowerCase();

        if (seenModels.has(simplifiedTitle)) {
            return false;
        }
        seenModels.add(simplifiedTitle);
        return true;
    });
}


export async function executeMedhaSearch(db, userQuery, page = 1, limit = 20) {
    const parsed = await parseQueryWithMedha(userQuery);

    if (parsed.needs_clarification) {
        return ({
            needs_clarification: true,
            refinement_question: parsed.refinement_question,
            quick_chips: parsed.quick_chips,
            collection: null,
            deduplicatedResults: []
        });
    } else {
        // 1. Never query a collection just because the model named it
        const targetCollection = COLLECTIONS.includes(parsed.collection) ? parsed.collection : 'mobile';

        // 2. Build the filter
        const filter = cleanFilter(parsed.mongo_filter, targetCollection);

        filter.deal_price = {
            ...filter.deal_price,
            $gt: 0 // Never return zero or negative prices
        };

        const keyword = cleanKeyword(parsed.search_keyword, parsed.mongo_filter);

        // console.log('MongoDB filter:', JSON.stringify(filter, null, 2));

        const sort = parsed.mongo_sort && Object.keys(parsed.mongo_sort).length > 0
            ? parsed.mongo_sort
            : { rating: -1 };

        // console.log('MongoDB sort:', JSON.stringify(sort, null, 2));
        // 3. Query the dynamically routed collection
        const find = (query) => db.collection(targetCollection)
            .find(query)
            .sort(sort)
            .skip((page - 1) * limit)
            .limit(limit)
            .toArray();

        let results;
        if (keyword) {
            // Quoted words must all be in the product; unquoted, any one is enough
            const everyWord = keyword.split(' ').map((word) => `"${word}"`).join(' ');
            results = await find({ ...filter, $text: { $search: everyWord } });
            if (!results.length && page === 1) {
                results = await find({ ...filter, $text: { $search: keyword } });
            }
        } else {
            results = await find(filter);
        }

        return {
            collection: targetCollection,
            deduplicatedResults: deduplicateModels(results),
            refinement: {
                question: parsed.refinement_question,
                chips: parsed.quick_chips,
            },
        };
    }
}