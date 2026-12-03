import { simpleRerank, type RerankCandidate } from '../simple-rerank';

/**
 * s479 CALDO-CUP: getProcessedMeatPenalty() (simple-rerank.ts) read `chicken soup` as plain chicken and charged every real
 * soup for its carbs, so a record that is not a soup won. The header of SOUP_DISH_QUERY owns the rule and its four arms.
 * OFF panels are the real records; a FatSecret record is a stand-in with made-up numbers.
 */

function cand(id: string, name: string, kcal: number, protein: number, carbs: number, fat: number, brandName?: string): RerankCandidate {
    return {
        id, name, brandName, score: 5, source: id.startsWith('fs_') ? 'fatsecret' : 'openfoodfacts',
        nutrition: { kcal, protein, carbs, fat, per100g: true },
    };
}

function winner(query: string, rawLine: string, cands: RerankCandidate[]) {
    return simpleRerank(query, cands, undefined, rawLine, false, undefined, false).winner?.id;
}

/** What the carb check costs this record: its base score with 0 g carbs less its base score with `carbs`. */
function charge(query: string, name: string, carbs: number, kcal = 60): number {
    const r = simpleRerank(query, [cand('off_0', name, kcal, 4, 0, 2), cand('off_1', name, kcal, 4, carbs, 2)], undefined, query, false, undefined, false);
    const base = (id: string) => r.rerankPool!.find((p) => p.foodId === id)!.baseScore;
    return Math.round((base('off_0') - base('off_1')) * 1000) / 1000;
}

describe('the soup wins a bare soup name', () => {
    const chickenSoup = [
        cand('off_9319709801902', 'Chicken Soup', 96.8, 15.9, 2, 2.5, 'Lew9s & Son'),
        cand('fs_standin', 'Chicken Soup', 32, 2, 4, 1),
        cand('off_9400547021475', 'Chicken Soup', 39.2, 2.49, 4.91, 1.09, 'Watties'),
    ];
    it.each(['a cup of chicken soup', 'chicken soup', 'una taza de caldo de pollo', 'una taza de sopa de pollo'])(
        '%s: the generic soup, not the 97 kcal record', (raw) => {
            expect(winner('chicken soup', raw, chickenSoup)).toBe('fs_standin');
        });

    it('a cup of beef stew: the stew, not the 20 kcal record', () => {
        expect(winner('beef stew', 'a cup of beef stew', [
            cand('off_8809778495108', 'Beef stew', 20, 3, 0.28, 0.8, 'The food Life'),
            cand('fs_standin', 'Beef Stew', 90, 7, 7, 4),
        ])).toBe('fs_standin');
    });

    it('chicken soup dumplings: the dumplings, not a chicken dumpling soup', () => {
        expect(winner('chicken soup dumplings', 'chicken soup dumplings', [
            cand('off_0850055317284', 'Chicken Soup Dumplings', 141, 10, 18.2, 4.12, 'Laoban'),
            cand('off_0840134304618', 'Chicken Dumpling Soup', 81.6, 4.9, 6.53, 4.08),
        ])).toBe('off_0850055317284');
    });
});

describe('the waiver: the query is the dish, the record is one too, its carbs are a served one', () => {
    it.each([
        ['chicken soup', 'Chicken Soup', 4],
        ['chicken noodle soup', 'Chicken Noodle Soup', 10.1],
        ['beef stew', 'Beef Stew', 8],
        ['chicken soup with rice', 'Chicken Soup with Rice', 6],
        ['chicken noodle soup progresso', 'Chicken Noodle Soup', 6],
        ['turkey soup', 'Turkey Soup', 15],
        ['chicken and dumpling soup', 'Chicken & Dumpling Soup', 9, 250],
    ])('%s -> "%s" at %s g carbs is not charged', (query, name, carbs, kcal = 60) => {
        expect(charge(query, name, carbs, kcal)).toBe(0);
    });
});

describe('the check stays', () => {
    it.each([
        ['a dry mix', 'chicken noodle soup', 'Chicken Noodle Soup', 46, 0.4],
        ['just over a served soup', 'turkey soup', 'Turkey Soup', 15.1, 0.4],
        ['a cut of meat that says stew', 'beef stew meat', 'Beef Stew Meat', 6, 0.4],
        ['the same cut, reversed', 'stew beef', 'Beef Stew', 7, 0.4],
        ['dumplings that say soup', 'chicken soup dumplings', 'Chicken Soup', 8, 0.4],
        ['a record that is dumplings', 'pork soup', 'Pork Soup Dumplings', 13, 0.4],
        ['a low-carb dry powder', 'chicken soup', 'Bone Broth Protein Chicken Soup', 4.65, 0.25, 419],
        ['just over a served soup in kcal', 'chicken soup', 'Chicken Soup', 8, 0.4, 251],
        ['a record that is no stew', 'beef stew', 'Original Beef Jerky', 7.1, 0.4],
        ['a condensed cream soup', 'cream of chicken soup', 'Cream of Chicken Soup', 8, 0.4],
        ['a broth', 'chicken broth', 'Chicken Broth', 7, 0.4],
        ['chili', 'beef chili', 'Beef Chili', 8, 0.4],
        ['any other dish (the held rule)', 'chicken caesar salad', 'Chicken Caesar Salad', 8, 0.4],
        ['plain meat, light', 'chicken breast', 'Chicken Breast', 3, 0.25],
        ['plain meat, heavy', 'chicken breast', 'Chicken Breast', 7.2, 0.4],
    ])('%s: %s -> "%s" at %s g carbs is charged %s', (_why, query, name, carbs, expected, kcal = 60) => {
        expect(charge(query, name, carbs, kcal)).toBe(expected);
    });
});
