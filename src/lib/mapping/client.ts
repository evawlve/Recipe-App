import { logger } from '../logger';
import {
  FATSECRET_CLIENT_ID,
  FATSECRET_CLIENT_SECRET,
  FATSECRET_REGION,
  FATSECRET_SCOPE,
  FATSECRET_BARCODE_REGION,
  FATSECRET_TIMEOUT_MS,
} from './config';

const DEFAULT_BASE_URL = 'https://platform.fatsecret.com/rest/server.api';
const DEFAULT_OAUTH_URL = 'https://oauth.fatsecret.com/connect/token';

export type FatSecretFoodType = 'Generic' | 'Brand' | string;

export interface FatSecretServing {
  id?: string | null;
  description?: string | null;
  metricServingAmount?: number | null;
  metricServingUnit?: string | null;
  numberOfUnits?: number | null;
  measurementDescription?: string | null;
  servingWeightGrams?: number | null;
  calories?: number | null;
  carbohydrate?: number | null;
  protein?: number | null;
  fat?: number | null;
  saturatedFat?: number | null;
  polyunsaturatedFat?: number | null;
  monounsaturatedFat?: number | null;
  transFat?: number | null;
  cholesterol?: number | null;
  sodium?: number | null;
  potassium?: number | null;
  fiber?: number | null;
  sugar?: number | null;
}

export interface FatSecretFoodSummary {
  id: string;
  name: string;
  brandName?: string | null;
  foodType?: FatSecretFoodType;
  description?: string | null;
  country?: string | null;
  servings?: FatSecretServing[];
}

export interface FatSecretFoodDetails extends FatSecretFoodSummary {
  servings: FatSecretServing[];
}

export interface FatSecretSearchResponse {
  foods: FatSecretFoodSummary[];
  totalResults: number;
  maxResults: number;
  pageNumber: number;
}

export interface FatSecretNlpFoodEntry {
  foodId: string;
  foodName: string;
  brandName?: string | null;
  servingId?: string | null;
  servingDescription?: string | null;
  servingWeightGrams?: number | null;
  servings?: FatSecretServing[];
}

export interface FatSecretNlpParseResponse {
  entries: FatSecretNlpFoodEntry[];
}

export interface FatSecretClientOptions {
  clientId?: string;
  clientSecret?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  baseUrl?: string;
  oauthUrl?: string;
}

/**
 * What a 2xx foods.search.v4 answer looked like (s481 FS-EMPTY-OBSERVE). Shape facts only:
 * never a food id, name, brand, serving or panel. A non-2xx status, an `error` payload and a
 * body that is not JSON all THROW in request(), so they never reach this.
 * - `foods`: at least one food survived normalizeFoods().
 * - `zero_results`: a results container (`foods_search` or `foods`) whose total_results is 0, no food node.
 * - `container_without_foods`: a results container, no food node, total_results not 0 or absent.
 * - `foods_all_invalid`: a food node whose every entry normalizeFoods() dropped (no food_id / food_name).
 * - `no_container`: neither `foods_search` nor `foods` in the payload.
 */
export type FatSecretAnswerShape =
  | 'foods'
  | 'zero_results'
  | 'container_without_foods'
  | 'foods_all_invalid'
  | 'no_container';

/** Out-param a caller may pass in FatSecretSearchOptions.answer; searchFoodsV4() fills it. */
export interface FatSecretSearchAnswer {
  shape?: FatSecretAnswerShape;
  /** The container's total_results as a number; null when absent or not numeric. */
  totalResults?: number | null;
  /** How many entries the food node held BEFORE normalizeFoods() (0 when there is none). */
  rawFoods?: number;
}

export interface FatSecretSearchOptions {
  maxResults?: number;
  pageNumber?: number;
  /** Per-call timeout override (ms); falls back to the instance timeoutMs. */
  timeoutMs?: number;
  /** Optional out-param: filled by searchFoodsV4() from a 2xx answer; untouched when it throws. */
  answer?: FatSecretSearchAnswer;
}

export interface FatSecretAutocompleteHit {
  value: string;
}

export interface FatSecretRecipeSummary {
  id: string;
  name: string;
  description?: string | null;
  servings?: number | null;
  ingredients?: string[];
}

export interface FatSecretRecipeDetails extends FatSecretRecipeSummary {
  ingredients: string[];
  directions?: string | null;
}

export class FatSecretError extends Error {
  constructor(message: string, public status?: number, public responseBody?: any) {
    super(message);
    this.name = 'FatSecretError';
  }
}

export class FatSecretAuthError extends FatSecretError {
  constructor(message: string, status?: number, responseBody?: any) {
    super(message, status, responseBody);
    this.name = 'FatSecretAuthError';
  }
}

export class FatSecretRateLimitError extends FatSecretError {
  constructor(message: string, status?: number, responseBody?: any) {
    super(message, status, responseBody);
    this.name = 'FatSecretRateLimitError';
  }
}

interface OAuthTokenResponse {
  access_token: string;
  token_type: string;
  expires_in: number;
  scope?: string;
}

export class FatSecretClient {
  private readonly clientId: string;
  private readonly clientSecret: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;
  private readonly baseUrl: string;
  private readonly oauthUrl: string;
  private token: { value: string; expiresAt: number } | null = null;

  constructor(options: FatSecretClientOptions = {}) {
    this.clientId = options.clientId ?? FATSECRET_CLIENT_ID;
    this.clientSecret = options.clientSecret ?? FATSECRET_CLIENT_SECRET;
    this.timeoutMs = options.timeoutMs ?? FATSECRET_TIMEOUT_MS;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.baseUrl = options.baseUrl ?? DEFAULT_BASE_URL;
    this.oauthUrl = options.oauthUrl ?? DEFAULT_OAUTH_URL;
  }

  async searchFoods(query: string, opts: FatSecretSearchOptions = {}): Promise<FatSecretSearchResponse> {
    const response = await this.request<any>({
      method: 'foods.search.v4',
      search_expression: query,
      max_results: String(opts.maxResults ?? 8),
      page_number: String(opts.pageNumber ?? 0),
    });

    const foods = normalizeFoods(response?.foods?.food);
    return {
      foods,
      totalResults: Number(response?.foods?.total_results ?? foods.length),
      maxResults: Number(response?.foods?.max_results ?? foods.length),
      pageNumber: Number(response?.foods?.page_number ?? 0),
    };
  }

  async searchFoodsV4(query: string, opts: FatSecretSearchOptions = {}): Promise<FatSecretFoodSummary[]> {
    const response = await this.request<any>(
      {
        method: 'foods.search.v4',
        search_expression: query,
        max_results: String(opts.maxResults ?? 8),
        page_number: String(opts.pageNumber ?? 0),
      },
      { timeoutMs: opts.timeoutMs },
    );

    const foodsNode =
      response?.foods_search?.results?.food ??
      response?.foods_search?.food ??
      response?.foods?.food ??
      null;

    const foods = normalizeFoods(foodsNode);
    if (opts.answer) describeSearchAnswer(opts.answer, response, foodsNode, foods.length);
    return foods;
  }

  async autocompleteFoods(query: string, maxResults = 10): Promise<FatSecretAutocompleteHit[]> {
    if (!query.trim()) return [];
    const response = await this.request<any>({
      method: 'foods.autocomplete.v2',
      expression: query,
      max_results: String(maxResults),
      region: FATSECRET_REGION,
    });
    const hits = response?.suggestions?.results?.suggestion ?? response?.suggestions?.suggestion;
    if (!hits) return [];
    const arr = Array.isArray(hits) ? hits : [hits];
    return arr
      .map((h: any) => ({ value: String(h?.value ?? '').trim() }))
      .filter((h: FatSecretAutocompleteHit) => Boolean(h.value));
  }

  async searchRecipes(query: string, maxResults = 5, pageNumber = 0): Promise<FatSecretRecipeSummary[]> {
    if (!query.trim()) return [];
    const response = await this.request<any>({
      method: 'recipes.search.v3',
      search_expression: query,
      max_results: String(maxResults),
      page_number: String(pageNumber),
    });
    const recipesNode =
      response?.recipes_search?.results?.recipe ??
      response?.recipes?.recipe ??
      response?.recipes_search?.recipe ??
      null;
    const arr = Array.isArray(recipesNode) ? recipesNode : recipesNode ? [recipesNode] : [];
    return arr
      .map((r: any) => ({
        id: String(r?.recipe_id ?? '').trim(),
        name: String(r?.recipe_name ?? '').trim(),
        description: r?.recipe_description ?? null,
        servings: r?.number_of_servings ? Number(r.number_of_servings) : null,
        ingredients: extractRecipeIngredients(r),
      }))
      .filter((r: FatSecretRecipeSummary) => Boolean(r.id) && Boolean(r.name));
  }

  async getRecipeDetails(recipeId: string): Promise<FatSecretRecipeDetails | null> {
    if (!recipeId) return null;
    let response: any;
    
    // Try recipe.get.v3 first (singular, as per API docs)
    try {
      response = await this.request<any>({
        method: 'recipe.get.v3',
        recipe_id: recipeId,
      });
    } catch (err) {
      // Log the error for debugging
      if (err instanceof FatSecretError) {
        logger.warn('fatsecret.recipe.get.v3_failed', {
          recipeId,
          status: err.status,
          message: err.message,
          responseBody: err.responseBody,
        });
      } else {
        logger.warn('fatsecret.recipe.get.v3_error', {
          recipeId,
          message: (err as Error).message,
        });
      }
      
      // Try recipe.get.v2 (singular v2)
      try {
        response = await this.request<any>({
          method: 'recipe.get.v2',
          recipe_id: recipeId,
        });
        logger.info('fatsecret.recipe.get.v2_success', { recipeId });
      } catch (v2Err) {
        logger.warn('fatsecret.recipe.get.v2_failed', {
          recipeId,
          message: v2Err instanceof Error ? v2Err.message : String(v2Err),
        });
        
        // Try recipes.get.v3 (plural, legacy support)
        try {
          response = await this.request<any>({
            method: 'recipes.get.v3',
            recipe_id: recipeId,
          });
          logger.info('fatsecret.recipes.get.v3_success', { recipeId });
        } catch (pluralV3Err) {
          logger.warn('fatsecret.recipes.get.v3_failed', {
            recipeId,
            message: pluralV3Err instanceof Error ? pluralV3Err.message : String(pluralV3Err),
          });
          
          // Try recipes.get.v2 (plural v2, legacy support)
          try {
            response = await this.request<any>({
              method: 'recipes.get.v2',
              recipe_id: recipeId,
            });
            logger.info('fatsecret.recipes.get.v2_success', { recipeId });
          } catch (pluralV2Err) {
            logger.warn('fatsecret.recipes.get.v2_failed', {
              recipeId,
              message: pluralV2Err instanceof Error ? pluralV2Err.message : String(pluralV2Err),
            });
            // All methods failed, return null so callers can use search payload
            return null;
          }
        }
      }
    }
    const recipe = response?.recipe;
    if (!recipe) {
      logger.warn('fatsecret.recipe.get.no_recipe_in_response', {
        recipeId,
        responseKeys: Object.keys(response || {}),
      });
      return null;
    }
    const ingredientsRaw = recipe?.ingredients?.ingredient ?? recipe?.ingredients ?? [];
    const ingredientsArr = Array.isArray(ingredientsRaw) ? ingredientsRaw : [ingredientsRaw];
    const ingredients = ingredientsArr
      .map((i: any) => String(i?.ingredient_description ?? i?.ingredient ?? '').trim())
      .filter(Boolean);
    const directions = Array.isArray(recipe?.directions?.direction)
      ? recipe.directions.direction.map((d: any) => d?.direction_description).filter(Boolean).join('\n')
      : recipe?.directions?.direction_description ?? recipe?.directions ?? null;
    
    logger.info('fatsecret.recipe.get.success', {
      recipeId,
      ingredientCount: ingredients.length,
      hasDirections: !!directions,
    });
    
    return {
      id: String(recipe.recipe_id ?? '').trim(),
      name: String(recipe.recipe_name ?? '').trim(),
      description: recipe.recipe_description ?? null,
      servings: recipe.number_of_servings ? Number(recipe.number_of_servings) : null,
      ingredients: ingredients.length ? ingredients : extractRecipeIngredients(recipe),
      directions,
    };
  }

  async getFood(foodId: string): Promise<FatSecretFoodDetails | null> {
    if (!foodId) return null;
    const response = await this.request<any>({
      method: 'food.get.v4',
      food_id: foodId,
    });
    const food = response?.food;
    if (!food) return null;
    return normalizeFoodDetails(food);
  }

  async getFoodDetails(foodId: string): Promise<FatSecretFoodDetails | null> {
    return this.getFood(foodId);
  }

  async getFoodById(foodId: string): Promise<FatSecretFoodDetails | null> {
    return this.getFood(foodId);
  }

  async getFoodByBarcode(barcode: string): Promise<FatSecretFoodDetails | null> {
    if (!barcode) return null;
    try {
      const response = await this.request<any>({
        method: 'food.find_id_for_barcode',
        barcode,
        region: FATSECRET_BARCODE_REGION,
      });

      const rawFoodId =
        response?.food_id ??
        response?.food?.food_id ??
        (Array.isArray(response?.foods?.food)
          ? response.foods.food[0]?.food_id
          : response?.foods?.food?.food_id) ??
        null;

      const foodIdValue =
        typeof rawFoodId === 'object' && rawFoodId !== null && 'value' in rawFoodId
          ? rawFoodId.value
          : rawFoodId;

      const foodIdStr = String(foodIdValue ?? '').trim();
      if (!foodIdStr) {
        return null;
      }

      try {
        return await this.getFood(foodIdStr);
      } catch (getFoodErr) {
        // Catch errors from getFood (e.g., invalid food_id) and return null
        if (getFoodErr instanceof FatSecretError) {
          if (getFoodErr.status === 404 || getFoodErr.message?.includes('Invalid long value')) {
            return null;
          }
        }
        throw getFoodErr;
      }
    } catch (err) {
      if (err instanceof FatSecretError && err.status === 404) {
        return null;
      }
      // Also catch invalid food_id errors and return null
      if (err instanceof FatSecretError && (err.message?.includes('Invalid long value') || err.message?.includes('Invalid'))) {
        return null;
      }
      throw err;
    }
  }

  async nlpParse(text: string): Promise<FatSecretNlpParseResponse | null> {
    if (!text.trim()) return null;
    try {
      const response = await this.request<any>({
        method: 'food_entries.parse.v2',
        text,
      });
      const entriesRaw = response?.food_entries?.food_entry;
      if (!entriesRaw) return null;
      const entries = normalizeNlpEntries(entriesRaw);
      return { entries };
    } catch (err) {
      if (err instanceof FatSecretError && err.status === 404) {
        return null;
      }
      if (err instanceof FatSecretRateLimitError) {
        throw err;
      }
      logger.warn('fatsecret.nlp_parse_failed', { error: (err as Error).message });
      return null;
    }
  }

  private async request<T>(params: Record<string, string>, opts: { timeoutMs?: number } = {}): Promise<T> {
    if (!this.clientId || !this.clientSecret) {
      throw new FatSecretAuthError('Missing FatSecret client credentials');
    }

    // Build params: default region can be overridden by params.region
    const queryParams: Record<string, string> = {
      format: 'json',
      region: FATSECRET_REGION,
      ...params,
    };
    const query = new URLSearchParams(queryParams);

    const token = await this.getAccessToken();

    const url = `${this.baseUrl}?${query.toString()}`;
    let response = await this.fetchWithTimeout(url, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
      },
    }, opts.timeoutMs);

    if (response.status === 401) {
      this.token = null;
      const retryToken = await this.getAccessToken(true);
      response = await this.fetchWithTimeout(url, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${retryToken}`,
        },
      }, opts.timeoutMs);
    }

    if (response.status === 429) {
      throw new FatSecretRateLimitError('FatSecret rate limit exceeded', response.status, await safeJson(response));
    }

    if (!response.ok) {
      throw new FatSecretError(`FatSecret request failed (${response.status})`, response.status, await safeJson(response));
    }

    const payload = await response.json();

    if ((payload as any)?.error) {
      const err = (payload as any).error;

      throw new FatSecretError(
        `FatSecret error ${err.code ?? ''}: ${err.message ?? 'unknown'}`,
        response.status,
        payload
      );
    }

    return payload as T;
  }

  private async getAccessToken(forceRefresh = false): Promise<string> {
    if (!forceRefresh && this.token && this.token.expiresAt > Date.now() + 5000) {
      return this.token.value;
    }

    const body = new URLSearchParams({
      grant_type: 'client_credentials',
      scope: FATSECRET_SCOPE,
    });

    const auth = Buffer.from(`${this.clientId}:${this.clientSecret}`).toString('base64');
    const response = await this.fetchWithTimeout(this.oauthUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Authorization: `Basic ${auth}`,
      },
      body: body.toString(),
    });

    if (!response.ok) {
      throw new FatSecretAuthError(`Failed to obtain FatSecret token (${response.status})`, response.status, await safeJson(response));
    }

    const data = (await response.json()) as OAuthTokenResponse;
    const expiresInMs = Math.max(30_000, data.expires_in * 1000);
    this.token = {
      value: data.access_token,
      expiresAt: Date.now() + expiresInMs,
    };

    return data.access_token;
  }

  private async fetchWithTimeout(url: string, init: RequestInit, timeoutMs?: number): Promise<Response> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs ?? this.timeoutMs);
    try {
      return await this.fetchImpl(url, { ...init, signal: controller.signal });
    } finally {
      clearTimeout(timeout);
    }
  }
}

/** Fills a FatSecretSearchAnswer from a 2xx foods.search.v4 payload (shape facts only). */
function describeSearchAnswer(answer: FatSecretSearchAnswer, response: any, foodsNode: any, kept: number): void {
  const container = response?.foods_search ?? response?.foods ?? null;
  const rawFoods = foodsNode == null ? 0 : Array.isArray(foodsNode) ? foodsNode.length : 1;
  const total = Number(container?.total_results);
  answer.totalResults = container?.total_results == null || !Number.isFinite(total) ? null : total;
  answer.rawFoods = rawFoods;
  answer.shape =
    kept > 0 ? 'foods'
      : rawFoods > 0 ? 'foods_all_invalid'
        : container == null ? 'no_container'
          : answer.totalResults === 0 ? 'zero_results'
            : 'container_without_foods';
}

function normalizeFoods(raw: any): FatSecretFoodSummary[] {
  if (!raw) return [];
  const foodsArray = Array.isArray(raw) ? raw : [raw];
  return foodsArray
    .map(normalizeFoodSummary)
    .filter((food): food is FatSecretFoodSummary => Boolean(food));
}

function normalizeFoodSummary(raw: any): FatSecretFoodSummary | null {
  if (!raw || !raw.food_id || !raw.food_name) return null;
  return {
    id: String(raw.food_id),
    name: String(raw.food_name),
    brandName: raw.brand_name ?? null,
    foodType: raw.food_type ?? undefined,
    description: raw.food_description ?? null,
    country: raw.country ?? null,
    servings: normalizeServings(raw.servings?.serving),
  };
}

function normalizeFoodDetails(raw: any): FatSecretFoodDetails {
  return {
    id: String(raw.food_id),
    name: String(raw.food_name),
    brandName: raw.brand_name ?? null,
    foodType: raw.food_type ?? undefined,
    description: raw.food_description ?? null,
    country: raw.country ?? null,
    servings: normalizeServings(raw.servings?.serving),
  };
}

function normalizeServings(raw: any): FatSecretServing[] {
  if (!raw) return [];
  const arr = Array.isArray(raw) ? raw : [raw];
  return arr.map((serving: any) => ({
    id: serving.serving_id ? String(serving.serving_id) : null,
    description: serving.serving_description ?? serving.measurement_description ?? null,
    metricServingAmount: parseNumber(serving.metric_serving_amount),
    metricServingUnit: serving.metric_serving_unit ?? null,
    numberOfUnits: parseNumber(serving.number_of_units),
    measurementDescription: serving.measurement_description ?? null,
    servingWeightGrams: parseNumber(serving.serving_weight_grams),
    calories: parseNumber(serving.calories),
    carbohydrate: parseNumber(serving.carbohydrate),
    protein: parseNumber(serving.protein),
    fat: parseNumber(serving.fat),
    saturatedFat: parseNumber(serving.saturated_fat),
    polyunsaturatedFat: parseNumber(serving.polyunsaturated_fat),
    monounsaturatedFat: parseNumber(serving.monounsaturated_fat),
    transFat: parseNumber(serving.trans_fat),
    cholesterol: parseNumber(serving.cholesterol),
    sodium: parseNumber(serving.sodium),
    potassium: parseNumber(serving.potassium),
    fiber: parseNumber(serving.fiber),
    sugar: parseNumber(serving.sugar),
  }));
}

function normalizeNlpEntries(raw: any): FatSecretNlpFoodEntry[] {
  const arr = Array.isArray(raw) ? raw : [raw];
  return arr
    .map((entry: any) => ({
      foodId: entry.food_id ? String(entry.food_id) : '',
      foodName: entry.food_name ?? entry.food_entry_description ?? '',
      brandName: entry.brand_name ?? null,
      servingId: entry.serving_id ? String(entry.serving_id) : null,
      servingDescription: entry.serving_description ?? entry.measurement_description ?? null,
      servingWeightGrams: parseNumber(entry.serving_weight_grams ?? entry.metric_serving_amount),
      servings: normalizeServings(entry.servings?.serving ?? entry.serving),
    }))
    .filter(entry => Boolean(entry.foodId));
}

async function safeJson(response: Response) {
  try {
    return await response.clone().json();
  } catch {
    return null;
  }
}

function parseNumber(value: any): number | null {
  if (value == null || value === '') return null;
  const num = Number.parseFloat(value);
  return Number.isFinite(num) ? num : null;
}

function extractRecipeIngredients(recipe: any): string[] {
  const ingredientsRaw = recipe?.recipe_ingredients?.ingredient ?? recipe?.recipe_ingredients ?? [];
  const arr = Array.isArray(ingredientsRaw) ? ingredientsRaw : [ingredientsRaw];
  return arr
    .map((i: any) => String(i?.ingredient ?? i?.ingredient_description ?? '').trim())
    .filter(Boolean);
}
