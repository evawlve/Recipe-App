/**
 * Structured LLM Client
 * 
 * Unified client for all structured JSON LLM calls with:
 * - Provider fallback chain: Anthropic (optional head leg, dormant until ANTHROPIC_API_KEY is set;
 *   never on 'nutrition' / 'cache_validate', and, when ANTHROPIC_PURPOSES is non-empty, only for the listed purposes) → OpenRouter (cheap) → OpenAI (reliable)
 *   ('cache_validate' is its own single-entry chain: OpenRouter, or the Anthropic Messages API when VALIDATOR_AI_PROVIDER=anthropic)
 * - AbortController timeout
 * - Retry with exponential backoff
 * - Per-purpose concurrency limiters
 * - Metrics logging
 * 
 * @module structured-client
 * @since Jan 2026 - AI Cost Reduction Refactor
 */

import {
    FATSECRET_CACHE_AI_MODEL,
    OPENAI_API_BASE_URL,
    OPENROUTER_API_KEY,
    OPENROUTER_BASE_URL,
    ANTHROPIC_API_KEY,
    ANTHROPIC_API_BASE_URL,
    ANTHROPIC_CHEAP_MODEL,
    ANTHROPIC_PURPOSES,
    CHEAP_AI_MODEL_PRIMARY,
    CHEAP_AI_MODEL_FALLBACK,
    STRUCTURED_LLM_TIMEOUT_MS,
    STRUCTURED_LLM_MAX_RETRIES,
    OLLAMA_ENABLED,
    OLLAMA_BASE_URL,
    OLLAMA_MODEL,
    OLLAMA_TIMEOUT_MS,
    NUTRITION_AI_MODEL,
    VALIDATOR_AI_MODEL,
    VALIDATOR_AI_PROVIDER,
} from '../mapping/config';
// Type-only: this module has no use for the STRUCTURED_LLM_PURPOSES array value (the union is
// DERIVED from it, so `CONCURRENCY_LIMITS: Record<StructuredLlmPurpose, number>` is already
// exhaustive against it). Importing the value as well would add an unused-var lint warning for
// nothing. llm-usage-metrics.ts is the consumer of the array.
import type { StructuredLlmPurpose } from './llm-purposes';
import {
    recordLlmResponse,
    recordLlmFailure,
    recordLlmLogicalSuccess,
} from './llm-usage-metrics';

// ============================================================
// Types
// ============================================================

// The purpose list moved to ./llm-purposes so that llm-usage-metrics.ts — and through it
// /api/ok — can seed its per-purpose counters without importing this module (and with it
// ../mapping/config and dotenv). Re-exported here so every existing importer of
// `StructuredLlmPurpose` from 'structured-client' keeps compiling unchanged, and so
// `CONCURRENCY_LIMITS: Record<StructuredLlmPurpose, number>` below keeps its exhaustiveness check.
export type { StructuredLlmPurpose };
export type StructuredLlmProvider = 'ollama' | 'openrouter' | 'openai' | 'anthropic';

export interface StructuredLlmOptions {
    /** JSON schema for response_format */
    schema: object;
    /** System prompt */
    systemPrompt: string;
    /** User prompt */
    userPrompt: string;
    /** Purpose category for concurrency limiting, metrics, and provider routing */
    purpose: StructuredLlmPurpose;
    /** Timeout in ms (default: STRUCTURED_LLM_TIMEOUT_MS from config) */
    timeout?: number;
    /** Force a specific provider (bypasses purpose-based routing) */
    forceProvider?: StructuredLlmProvider;
    /** Optional max_tokens cap for the completion (omitted from the request when unset) */
    maxTokens?: number;
    /**
     * Optional caller cancellation (C70, S239). Once it aborts, a call still QUEUED for its
     * purpose's concurrency slot leaves the queue without ever taking one, an in-flight fetch is
     * aborted, and no further retry or provider fallback starts. The call then RESOLVES (it never
     * rejects) to { status: 'error', error: STRUCTURED_LLM_ABORTED_ERROR }. Omitted: nothing changes.
     */
    signal?: AbortSignal;
}

export interface StructuredLlmResult {
    status: 'success' | 'error';
    content?: Record<string, unknown>;
    provider: StructuredLlmProvider;
    model: string;
    raw?: unknown;
    error?: string;
    durationMs?: number;
}

/**
 * The `error` of a call ended by its caller's `signal`. Not a provider failure: the client logs
 * nothing for it and counts nothing beyond the one `failures` an aborted in-flight attempt is.
 */
export const STRUCTURED_LLM_ABORTED_ERROR = 'aborted_by_caller';

// ============================================================
// Simple Semaphore for Concurrency Limiting
// (Avoids ESM import issues with p-limit)
// ============================================================

class Semaphore {
    private permits: number;
    private waiting: Array<() => void> = [];
    private _activeCount = 0;

    constructor(permits: number) {
        this.permits = permits;
    }

    get activeCount(): number {
        return this._activeCount;
    }

    get pendingCount(): number {
        return this.waiting.length;
    }

    /**
     * Take a permit, waiting in FIFO order when none is free. Resolves true once the permit is
     * held. Resolves false, holding NOTHING (so there is nothing to release), only when `signal`
     * aborts first: an already-aborted signal never takes a permit, and an abort while queued
     * removes the waiter, so the next release() hands the permit to the next waiter instead.
     */
    async acquire(signal?: AbortSignal): Promise<boolean> {
        if (signal?.aborted) return false;
        if (this.permits > 0) {
            this.permits--;
            this._activeCount++;
            return true;
        }

        return new Promise<boolean>((resolve) => {
            const grant = (): void => {
                signal?.removeEventListener('abort', onAbort);
                this._activeCount++;
                resolve(true);
            };
            const onAbort = (): void => {
                const i = this.waiting.indexOf(grant);
                if (i !== -1) this.waiting.splice(i, 1);
                resolve(false);
            };
            this.waiting.push(grant);
            signal?.addEventListener('abort', onAbort, { once: true });
        });
    }

    release(): void {
        this._activeCount--;
        const next = this.waiting.shift();
        if (next) {
            next();
        } else {
            this.permits++;
        }
    }

    /**
     * Run `fn` holding a permit, released exactly once whatever `fn` does. With `abort`, a caller
     * whose signal fires while still queued gets `abort.onAbort()` instead and never holds a permit.
     */
    async run<T>(fn: () => Promise<T>, abort?: { signal: AbortSignal; onAbort: () => T }): Promise<T> {
        // acquire() can only return false when it was given a signal, i.e. when `abort` is set.
        if (!(await this.acquire(abort?.signal)) && abort) {
            return abort.onAbort();
        }
        try {
            return await fn();
        } finally {
            this.release();
        }
    }
}

// ============================================================
// Concurrency Limiters (per-purpose)
// ============================================================

const CONCURRENCY_LIMITS: Record<StructuredLlmPurpose, number> = {
    normalize: 10,
    serving: 5,
    ambiguous: 5,
    produce: 5,
    parse: 5,  // AI parse assist (Ollama only)
    simplify: 5,  // AI ingredient simplification fallback
    nutrition: 3,  // AI nutrition generation (rare, uses more capable model)
    cache_validate: 2,  // async post-save review flag (capable model, off the request path)
    suggest: 3,  // /api/nlp/suggest-phrases: its own slots, so a tap on Suggest never queues a food log
};

const limiters: Record<StructuredLlmPurpose, Semaphore> = {
    normalize: new Semaphore(CONCURRENCY_LIMITS.normalize),
    serving: new Semaphore(CONCURRENCY_LIMITS.serving),
    ambiguous: new Semaphore(CONCURRENCY_LIMITS.ambiguous),
    produce: new Semaphore(CONCURRENCY_LIMITS.produce),
    parse: new Semaphore(CONCURRENCY_LIMITS.parse),
    simplify: new Semaphore(CONCURRENCY_LIMITS.simplify),
    nutrition: new Semaphore(CONCURRENCY_LIMITS.nutrition),
    cache_validate: new Semaphore(CONCURRENCY_LIMITS.cache_validate),
    suggest: new Semaphore(CONCURRENCY_LIMITS.suggest),
};

// ============================================================
// Provider Configuration
// ============================================================

interface ProviderConfig {
    name: StructuredLlmProvider;
    baseUrl: string;
    apiKey: string;
    model: string;
}

const OPENAI_API_KEY = process.env.OPENAI_API_KEY ?? '';

/**
 * Build the provider chain based on purpose and optional forceProvider.
 * 
 * Provider routing strategy:
 * - 'parse' purpose: Ollama ONLY (no cloud fallback) - for simple structural extraction
 * - 'cache_validate': a single-entry chain, no fallback: OpenRouter, or the Anthropic Messages API
 *   when VALIDATOR_AI_PROVIDER=anthropic
 * - All other purposes: Cloud providers only (OpenRouter → OpenAI) - for complex reasoning
 * - Anthropic (Messages API) heads the cloud chain ONLY when ANTHROPIC_API_KEY is set and the
 *   purpose is neither 'nutrition' nor 'cache_validate' (the head leg never covers those two); an empty key leaves every chain unchanged, and, when ANTHROPIC_PURPOSES is non-empty, only for the listed purposes
 * - forceProvider: Overrides purpose-based routing to use a single specific provider
 */
export function getProviderChain(
    purpose: StructuredLlmPurpose,
    forceProvider?: StructuredLlmProvider
): ProviderConfig[] {
    const chain: ProviderConfig[] = [];

    // Handle forceProvider override
    if (forceProvider === 'ollama' && OLLAMA_ENABLED) {
        return [{
            name: 'ollama',
            baseUrl: OLLAMA_BASE_URL,
            apiKey: 'ollama',
            model: OLLAMA_MODEL,
        }];
    }
    if (forceProvider === 'openrouter' && OPENROUTER_API_KEY) {
        return [
            {
                name: 'openrouter',
                baseUrl: OPENROUTER_BASE_URL,
                apiKey: OPENROUTER_API_KEY,
                model: CHEAP_AI_MODEL_PRIMARY,
            },
            {
                name: 'openrouter',
                baseUrl: OPENROUTER_BASE_URL,
                apiKey: OPENROUTER_API_KEY,
                model: CHEAP_AI_MODEL_FALLBACK,
            },
        ];
    }
    if (forceProvider === 'anthropic' && ANTHROPIC_API_KEY) {
        return [{
            name: 'anthropic',
            baseUrl: ANTHROPIC_API_BASE_URL,
            apiKey: ANTHROPIC_API_KEY,
            model: ANTHROPIC_CHEAP_MODEL,
        }];
    }
    if (forceProvider === 'openai' && OPENAI_API_KEY) {
        return [{
            name: 'openai',
            baseUrl: OPENAI_API_BASE_URL,
            apiKey: OPENAI_API_KEY,
            model: FATSECRET_CACHE_AI_MODEL,
        }];
    }

    // Purpose-based routing:
    // 1. Local Ollama (first in chain for 'parse' purpose if enabled)
    if (OLLAMA_ENABLED && purpose === 'parse') {
        chain.push({
            name: 'ollama',
            baseUrl: OLLAMA_BASE_URL,
            apiKey: 'ollama',
            model: OLLAMA_MODEL,
        });
    }

    // cache_validate runs on the capable tier ONLY — a single-entry chain
    // with NO cheap fallback legs and no OpenAI leg. The one entry is OpenRouter,
    // or the Anthropic Messages API when VALIDATOR_AI_PROVIDER=anthropic (model
    // stays VALIDATOR_AI_MODEL: the verdict guard compares against it). The
    // Anthropic head leg below never covers this purpose. The 2026-08-10 audit
    // measured the gpt-4o-mini class FAILING the retention bar for this task,
    // so a failed capable call must surface as status:'error' (→ no verdict
    // row, the module's fail-closed path), never as a silently-cheap verdict:
    // a retired/typo'd slug 400s on every call and would otherwise route ALL
    // validation to the cheap tier indefinitely. Unset model → empty chain →
    // error (the shouldRunCacheValidator gate makes that unreachable from the
    // hook; this covers direct script callers).
    if (purpose === 'cache_validate') {
        if (VALIDATOR_AI_PROVIDER === 'anthropic') {
            return VALIDATOR_AI_MODEL !== '' && ANTHROPIC_API_KEY
                ? [{
                    name: 'anthropic',
                    baseUrl: ANTHROPIC_API_BASE_URL,
                    apiKey: ANTHROPIC_API_KEY,
                    model: VALIDATOR_AI_MODEL,
                }]
                : [];
        }
        return VALIDATOR_AI_MODEL !== '' && OPENROUTER_API_KEY
            ? [{
                name: 'openrouter',
                baseUrl: OPENROUTER_BASE_URL,
                apiKey: OPENROUTER_API_KEY,
                model: VALIDATOR_AI_MODEL,
            }]
            : [];
    }

    // 2. Cloud providers (OpenRouter -> OpenAI fallback)
    const useCapableModel = purpose === 'nutrition';

    // Anthropic head leg (dormant while ANTHROPIC_API_KEY is empty). Not on 'nutrition' (capable
    // tier) and never reached for 'cache_validate' (returned above; it is a single-entry chain on OpenRouter or, with VALIDATOR_AI_PROVIDER=anthropic, on the Messages API). When ANTHROPIC_PURPOSES is non-empty, only for
    // the listed purposes. A drained balance 400s and
    // the chain falls through to OpenRouter.
    if (ANTHROPIC_API_KEY && !useCapableModel && (ANTHROPIC_PURPOSES.length === 0 || ANTHROPIC_PURPOSES.includes(purpose))) {
        chain.push({
            name: 'anthropic',
            baseUrl: ANTHROPIC_API_BASE_URL,
            apiKey: ANTHROPIC_API_KEY,
            model: ANTHROPIC_CHEAP_MODEL,
        });
    }

    // OpenRouter primary (cheap cloud)
    if (OPENROUTER_API_KEY) {
        chain.push({
            name: 'openrouter',
            baseUrl: OPENROUTER_BASE_URL,
            apiKey: OPENROUTER_API_KEY,
            model: useCapableModel ? NUTRITION_AI_MODEL : CHEAP_AI_MODEL_PRIMARY,
        });

        // OpenRouter fallback (also cheap, different model)
        chain.push({
            name: 'openrouter',
            baseUrl: OPENROUTER_BASE_URL,
            apiKey: OPENROUTER_API_KEY,
            model: useCapableModel ? CHEAP_AI_MODEL_PRIMARY : CHEAP_AI_MODEL_FALLBACK,
        });
    }

    // OpenAI fallback (reliable but more expensive)
    if (OPENAI_API_KEY) {
        chain.push({
            name: 'openai',
            baseUrl: OPENAI_API_BASE_URL,
            apiKey: OPENAI_API_KEY,
            model: FATSECRET_CACHE_AI_MODEL,
        });
    }

    return chain;
}

// ============================================================
// Helper Functions
// ============================================================

/**
 * Sleep for specified milliseconds. With a signal, an abort ends the sleep at once and clears its
 * timer; the retry loop re-checks `signal.aborted` before the next attempt.
 */
function sleep(ms: number, signal?: AbortSignal): Promise<void> {
    if (!signal) return new Promise((resolve) => setTimeout(resolve, ms));
    return new Promise((resolve) => {
        if (signal.aborted) {
            resolve();
            return;
        }
        const onAbort = (): void => {
            clearTimeout(timer);
            resolve();
        };
        const timer = setTimeout(() => {
            signal.removeEventListener('abort', onAbort);
            resolve();
        }, ms);
        signal.addEventListener('abort', onAbort, { once: true });
    });
}

/**
 * Check if error is retryable (rate limit or server error)
 */
function isRetryableError(status: number): boolean {
    return status === 429 || (status >= 500 && status < 600);
}

/**
 * Get backoff delay with exponential increase + jitter
 */
function getBackoffDelay(attempt: number): number {
    const baseDelay = 1000; // 1 second
    const maxDelay = 10000; // 10 seconds
    const exponentialDelay = Math.min(baseDelay * Math.pow(2, attempt), maxDelay);
    const jitter = Math.random() * 500; // 0-500ms jitter
    return exponentialDelay + jitter;
}

// ============================================================
// Core Request Function
// ============================================================

interface RequestResult {
    success: boolean;
    content?: Record<string, unknown>;
    raw?: unknown;
    error?: string;
    status?: number;
}

/**
 * Run a usage counter so that a throw inside it can NEVER change the outcome of the request it
 * measures. EVERY counter call in this module goes through here.
 *
 * WHY: all three counter calls sit inside code paths the request's own error handling owns. Called
 * directly, a throw from `recordLlmResponse()` would land in `makeRequest()`'s `catch` and be
 * turned into `{ success: false }` — converting an already-billed, perfectly good LLM answer into
 * a failure, and then into a retry that bills again. The instrument would be CAUSING the defect it
 * exists to measure. The `recordLlmLogicalSuccess()` call in `callStructuredLlm()` is worse still:
 * nothing catches there, so a throw would reject the promise the caller is awaiting.
 *
 * Swallowing is correct here and is not the fail-open instrument hole this repo keeps hitting. The
 * counters are advisory aggregates read through `/api/ok`, where `since`/`pid` and a structural
 * zero are already documented as "not a measurement"; the request's answer is not advisory. A lost
 * increment is a wrong NUMBER, a thrown increment is a wrong ANSWER. It is logged at `warn` so a
 * counter that is throwing is still discoverable.
 *
 * Mutation-proved by `src/lib/ai/__tests__/structured-client-telemetry-cannot-fail-the-call.test.ts`:
 * inline this `try` (call `record()` directly) and ALL FOUR of its tests die (measured
 * 2026-08-04). Guarded at the source level by the doc-check claim
 * `llm-counters-cannot-fail-the-request`.
 */
function countSafely(record: () => void): void {
    try {
        record();
    } catch (err) {
        console.warn(
            `[structured-llm] usage counter threw and was ignored: ${(err as Error)?.message}`
        );
    }
}

/**
 * THE SINGLE HTTP CHOKEPOINT for structured LLM egress, and therefore where the usage counters
 * live (Phase 0.5(c)).
 *
 * `purpose` is a parameter purely so the counters can be keyed by it — it does not affect the
 * request. It is NOT optional on purpose: a default would let a new call site silently drop its
 * calls out of the counters.
 *
 * The counter call sits immediately after the envelope is read and BEFORE the `rawContent` guard,
 * because `makeRequest` returns `success:false` for FOUR separate shapes of billed 2xx — an
 * envelope that fails `response.json()`, an empty `choices` array, content that fails
 * `JSON.parse`, and an `error` field inside the model's own JSON — and ALL FOUR WERE BILLED.
 * Counting in `callStructuredLlm()`'s success branch instead would rebuild a structural
 * undercount. Guarded by the doc-check claim `llm-usage-counted-before-the-content-guard`.
 *
 * EXACTLY ONE OUTCOME IS COUNTED PER ATTEMPT — `responses` if a 2xx came back, `failures` if none
 * ever did, so `responses + failures === attempts` and `responses` is an EXACT count of billed
 * provider responses rather than a lower bound. That is what `countResponse()` / `countFailure()`
 * below buy: the unparseable-envelope shape used to reach only the `catch` (one billed call
 * recorded as a failure and not as a response), and a `JSON.parse(rawContent)` throw used to
 * increment BOTH. Both are mutation-proved in
 * `src/lib/ai/__tests__/structured-client-usage-capture.test.ts`.
 */
async function makeRequest(
    provider: ProviderConfig,
    purpose: StructuredLlmPurpose,
    schema: object,
    systemPrompt: string,
    userPrompt: string,
    timeout: number,
    maxTokens?: number,
    signal?: AbortSignal
): Promise<RequestResult> {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeout);
    // The caller's signal (C70, S239) aborts this attempt through the SAME controller as the
    // per-attempt timeout, so it lands on the AbortError paths below and is counted exactly as a
    // timed-out attempt is. Linked by hand, not AbortSignal.any(), so no Node version floor;
    // unlinked in the finally below.
    const onCallerAbort = (): void => controller.abort();
    signal?.addEventListener('abort', onCallerAbort, { once: true });

    // One outcome per attempt. `countFailure()` is a no-op once a response has been counted, which
    // is what stops a post-body throw (`JSON.parse(rawContent)`, or `response.text()` on the error
    // path) from being billed twice — once as a response and again as a failure.
    let outcomeCounted = false;
    const countResponse = (usage: unknown, envelopeUnparsed: boolean): void => {
        outcomeCounted = true;
        countSafely(() =>
            recordLlmResponse({ purpose, model: provider.model, usage, envelopeUnparsed })
        );
    };
    const countFailure = (): void => {
        if (outcomeCounted) return;
        outcomeCounted = true;
        countSafely(() => recordLlmFailure({ purpose, model: provider.model }));
    };

    try {
        // Anthropic Messages API transport. Raw `fetch`, not `@anthropic-ai/sdk`: the SDK is not
        // installed, and package-lock.json and node_modules are in .stignore on both ends, so a
        // dependency would add an un-synced install step to the deploy recipe.
        // Counted through the same countResponse()/countFailure() closures as the OpenAI-shaped
        // path (no `cost` field: Anthropic returns none, the Console cost page owns dollars).
        if (provider.name === 'anthropic') {
            const aResponse = await fetch(`${provider.baseUrl}/messages`, {
                method: 'POST',
                headers: {
                    'content-type': 'application/json',
                    'x-api-key': provider.apiKey,
                    'anthropic-version': '2026-10-21',
                },
                body: JSON.stringify({
                    model: provider.model,
                    // On Haiku 5.5 thinking counts toward max_tokens, so a caller's cap sized for an
                    // OpenAI answer (ai-segmenter passes 600 on `parse`) is a FLOOR here, never a
                    // cap: a max_tokens stop is billed and then billed again on the next leg.
                    max_tokens: Math.max(maxTokens ?? 0, 2048),
                    system: systemPrompt,
                    messages: [{ role: 'user', content: userPrompt }],
                    // No temperature/top_p/top_k (400 on this API version), no response_format.
                    // `name`/`strict` belong to the OpenAI wrapper and are never forwarded.
                    output_config: {
                        effort: 'low',
                        format: {
                            type: 'json_schema',
                            schema: (schema as { schema?: object }).schema ?? schema,
                        },
                    },
                }),
                signal: controller.signal,
            });

            clearTimeout(timeoutId);

            if (!aResponse.ok) {
                // Never produced a 2xx body, so not billed. 429/5xx retry; a 400 (e.g. a drained
                // credit balance) falls to the next leg.
                countFailure();
                const errorBody = await aResponse.text();
                return {
                    success: false,
                    error: `HTTP ${aResponse.status}: ${errorBody}`,
                    status: aResponse.status,
                };
            }

            type AnthropicPayload = {
                content?: Array<{ type?: string; text?: string }>;
                stop_reason?: string;
                usage?: { input_tokens?: number; output_tokens?: number };
            };
            let aPayload: AnthropicPayload | null = null;
            let aEnvelopeError: Error | null = null;
            try {
                aPayload = (await aResponse.json()) as AnthropicPayload;
            } catch (err) {
                aPayload = null;
                aEnvelopeError = err as Error;
            }

            // A 2xx is in hand: billed whatever happens below, so count BEFORE any content guard.
            const aIn = aPayload?.usage?.input_tokens ?? 0;
            const aOut = aPayload?.usage?.output_tokens ?? 0;
            countResponse(
                aPayload?.usage
                    ? { prompt_tokens: aIn, completion_tokens: aOut, total_tokens: aIn + aOut }
                    : undefined,
                aEnvelopeError !== null
            );

            if (aEnvelopeError !== null) {
                return {
                    success: false,
                    error:
                        aEnvelopeError.name === 'AbortError'
                            ? `Request timeout (${timeout}ms)`
                            : `Unparseable response envelope from LLM provider: ${aEnvelopeError.message}`,
                };
            }

            const stopReason = aPayload?.stop_reason;
            if (stopReason === 'refusal' || stopReason === 'max_tokens') {
                return { success: false, error: `anthropic stop_reason=${stopReason}`, raw: aPayload };
            }

            // Haiku 5.5 thinks by default: `thinking` blocks may precede the text block.
            const text = aPayload?.content?.find((b) => b?.type === 'text')?.text;
            if (!text) {
                return { success: false, error: 'Empty response from LLM', raw: aPayload };
            }

            const aParsed = JSON.parse(text) as Record<string, unknown>;
            if (typeof aParsed.error === 'string' && aParsed.error.length > 0) {
                return { success: false, error: aParsed.error, raw: aParsed };
            }
            return { success: true, content: aParsed, raw: aParsed };
        }

        const headers: Record<string, string> = {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${provider.apiKey}`,
        };

        // OpenRouter requires additional headers
        if (provider.name === 'openrouter') {
            headers['HTTP-Referer'] = 'https://recipe-app.local';
            headers['X-Title'] = 'Recipe App Ingredient Mapping';
        }

        const response = await fetch(`${provider.baseUrl}/chat/completions`, {
            method: 'POST',
            headers,
            body: JSON.stringify({
                model: provider.model,
                response_format: { type: 'json_schema', json_schema: schema },
                messages: [
                    { role: 'system', content: systemPrompt },
                    { role: 'user', content: userPrompt },
                ],
                ...(maxTokens !== undefined ? { max_tokens: maxTokens } : {}),
            }),
            signal: controller.signal,
        });

        clearTimeout(timeoutId);

        if (!response.ok) {
            // Never produced a 2xx body, so not billed.
            countFailure();
            const errorBody = await response.text();
            return {
                success: false,
                error: `HTTP ${response.status}: ${errorBody}`,
                status: response.status,
            };
        }

        // The envelope is read INSIDE its own try. A 2xx whose body is not JSON at all (a proxy
        // error page, a truncated stream) was still billed, and letting `response.json()` throw
        // into the outer catch is exactly how `responses` became a lower bound: that call was
        // recorded as a failure and never as a response.
        let payload: {
            choices?: Array<{ message?: { content?: string } }>;
            usage?: unknown;
        } | null = null;
        let envelopeError: Error | null = null;
        try {
            payload = (await response.json()) as {
                choices?: Array<{ message?: { content?: string } }>;
                usage?: unknown;
            };
        } catch (err) {
            payload = null;
            envelopeError = err as Error;
        }

        // A 2xx is in hand: a model ran and we were billed, whatever happens to it below.
        // This line must stay ABOVE the rawContent guard — see the function docstring.
        //
        // The unparseable flag keys on `envelopeError`, NOT on `payload === null`. Those are not
        // the same predicate: a 2xx whose body is the JSON literal `null` parses perfectly and
        // leaves `payload` null with no error, so keying on the payload would record a clean parse
        // as an unparseable envelope AND interpolate a literal "undefined" into the caller's error
        // string. A null body is a billed, parsed response with no content — it belongs to the
        // `Empty response from LLM` guard below, which is where it now lands.
        countResponse(payload?.usage, envelopeError !== null);

        if (envelopeError !== null) {
            // The COUNTER's view and the CALLER's view of this failure differ on purpose. An abort
            // can land while the body is being read: for the counter that is still a billed 2xx
            // (above), but the caller must keep being told it timed out — the error string this
            // path used to produce, and the one the retry/fallback logic and its logs read.
            return {
                success: false,
                error:
                    envelopeError.name === 'AbortError'
                        ? `Request timeout (${timeout}ms)`
                        : `Unparseable response envelope from LLM provider: ${envelopeError.message}`,
            };
        }

        const rawContent = payload?.choices?.[0]?.message?.content;
        if (!rawContent) {
            return { success: false, error: 'Empty response from LLM', raw: payload };
        }

        const parsed = JSON.parse(rawContent) as Record<string, unknown>;

        // Check for error field in response
        if (typeof parsed.error === 'string' && parsed.error.length > 0) {
            return { success: false, error: parsed.error, raw: parsed };
        }

        return { success: true, content: parsed, raw: parsed };
    } catch (err) {
        clearTimeout(timeoutId);

        // Network error or abort: no 2xx body, not billed.
        //
        // A `JSON.parse(rawContent)` throw also lands here, and that attempt HAS already been
        // counted as a billed response — so this is a no-op for it. That is deliberate: without
        // the guard, one billed call would increment both `responses` and `failures` and the two
        // fields would stop summing to attempts.
        countFailure();

        if ((err as Error).name === 'AbortError') {
            return { success: false, error: `Request timeout (${timeout}ms)` };
        }

        return { success: false, error: (err as Error).message };
    } finally {
        signal?.removeEventListener('abort', onCallerAbort);
    }
}

// ============================================================
// Main Entry Point
// ============================================================

/**
 * Call a structured LLM with provider fallback chain.
 * 
 * Tries providers in order (OpenRouter → OpenAI) with retry on rate limits.
 * Respects per-purpose concurrency limits.
 * 
 * @example
 * ```typescript
 * const result = await callStructuredLlm({
 *   schema: MY_JSON_SCHEMA,
 *   systemPrompt: 'You are a nutrition assistant...',
 *   userPrompt: 'Normalize: 2 cups chopped onions',
 *   purpose: 'normalize',
 * });
 * 
 * if (result.status === 'success') {
 *   console.log(result.content); // Parsed JSON object
 *   console.log(`Used ${result.provider}/${result.model}`);
 * }
 * ```
 */
export async function callStructuredLlm(
    options: StructuredLlmOptions
): Promise<StructuredLlmResult> {
    const { schema, systemPrompt, userPrompt, purpose, timeout = STRUCTURED_LLM_TIMEOUT_MS, forceProvider, maxTokens, signal } = options;
    const limiter = limiters[purpose];
    const startTime = Date.now();

    // A call ended by its caller's signal. Deliberately NOT the all-providers-failed path: no
    // console.error, and no counter beyond the `failures` an aborted in-flight attempt already
    // counted in makeRequest() (an attempt that produced no 2xx, as that counter is defined).
    const aborted = (provider?: ProviderConfig): StructuredLlmResult => ({
        status: 'error',
        error: STRUCTURED_LLM_ABORTED_ERROR,
        provider: provider?.name ?? 'openai',
        model: provider?.model ?? 'none',
        durationMs: Date.now() - startTime,
    });

    return limiter.run(async () => {
        const providerChain = getProviderChain(purpose, forceProvider);

        if (providerChain.length === 0) {
            return {
                status: 'error',
                error: 'No API keys configured (need ANTHROPIC_API_KEY, OPENROUTER_API_KEY or OPENAI_API_KEY)',
                provider: 'openai',
                model: 'none',
                durationMs: Date.now() - startTime,
            };
        }

        let lastError: string | undefined;
        let lastProvider: ProviderConfig = providerChain[0];

        for (const provider of providerChain) {
            lastProvider = provider;

            for (let attempt = 0; attempt < STRUCTURED_LLM_MAX_RETRIES; attempt++) {
                // Before EVERY attempt: a slot granted as the signal fired, a retry after an
                // aborted backoff, and the first attempt of the next provider all stop here.
                if (signal?.aborted) return aborted(provider);
                const result = await makeRequest(provider, purpose, schema, systemPrompt, userPrompt, timeout, maxTokens, signal);

                if (result.success) {
                    const durationMs = Date.now() - startTime;

                    // Log successful call for metrics
                    console.log(
                        `[structured-llm] ${purpose} call successful: provider=${provider.name}, model=${provider.model}, duration=${durationMs}ms`
                    );

                    // Increment session metrics (still read by scripts/pilot-batch-import.ts —
                    // deliberately left untouched by 0.5(c)).
                    incrementAiCall(purpose);

                    // The "a line got an answer from a model" number. Distinct from the
                    // `responses` counter in makeRequest(), which counts billed 2xx responses:
                    // retries and provider fallback make responses >= logicalSuccesses.
                    //
                    // Through countSafely() because NOTHING catches here — a raw throw would
                    // reject the promise the caller is awaiting, i.e. the instrument would fail
                    // the very call it just observed succeed.
                    countSafely(() => recordLlmLogicalSuccess({ purpose, model: provider.model }));

                    return {
                        status: 'success',
                        content: result.content,
                        provider: provider.name,
                        model: provider.model,
                        raw: result.raw,
                        durationMs,
                    };
                }

                // Aborted mid-attempt: return quietly, not through the provider-failed logs.
                if (signal?.aborted) return aborted(provider);

                lastError = result.error;

                // If retryable error, backoff and retry with same provider
                if (result.status && isRetryableError(result.status) && attempt < STRUCTURED_LLM_MAX_RETRIES - 1) {
                    const delay = getBackoffDelay(attempt);
                    console.warn(
                        `[structured-llm] Retryable error (${result.status}) from ${provider.name}/${provider.model}, ` +
                        `retrying in ${delay}ms (attempt ${attempt + 1}/${STRUCTURED_LLM_MAX_RETRIES})`
                    );
                    await sleep(delay, signal);
                    continue;
                }

                // Non-retryable error or max retries reached - try next provider
                console.warn(
                    `[structured-llm] ${provider.name}/${provider.model} failed: ${result.error}`
                );
                break;
            }
        }

        // All providers failed
        const durationMs = Date.now() - startTime;
        console.error(
            `[structured-llm] All providers failed for ${purpose} call. Last error: ${lastError}`
        );

        return {
            status: 'error',
            error: lastError ?? 'All providers failed',
            provider: lastProvider.name,
            model: lastProvider.model,
            durationMs,
        };
    }, signal ? { signal, onAbort: () => aborted() } : undefined);
}

// ============================================================
// Utility Exports
// ============================================================

/**
 * Check if OpenRouter is configured (for conditional logic)
 */
export function isOpenRouterConfigured(): boolean {
    return !!OPENROUTER_API_KEY;
}

/**
 * Get current concurrency limit for a purpose
 */
export function getConcurrencyLimit(purpose: StructuredLlmPurpose): number {
    return CONCURRENCY_LIMITS[purpose];
}

/**
 * Get pending count for a purpose limiter
 */
export function getPendingCount(purpose: StructuredLlmPurpose): number {
    return limiters[purpose].pendingCount;
}

/**
 * Get active count for a purpose limiter
 */
export function getActiveCount(purpose: StructuredLlmPurpose): number {
    return limiters[purpose].activeCount;
}

// ============================================================
// AI Call Metrics Tracking (Step 9: Cost Metrics)
// ============================================================

export interface AiCallMetrics {
    /** Count of normalize calls made */
    normalize: number;
    /** Count of serving estimation calls */
    serving: number;
    /** Count of ambiguous unit estimation calls */
    ambiguous: number;
    /** Count of produce size estimation calls */
    produce: number;
    /** Count of AI parse assist calls (Ollama only) */
    parse: number;
    /** Count of AI simplify fallback calls */
    simplify: number;
    /** Count of AI nutrition generation calls */
    nutrition: number;
    /** Count of async post-save cache-validation calls */
    cache_validate: number;
    /** Count of phrase suggestion calls */
    suggest: number;
    /** Total LLM calls made */
    total: number;
    /** Count of LLM calls skipped by normalize gate */
    skippedByGate: number;
    /** Count of early cache hits (no pipeline run) */
    cacheHits: number;
}

// Session metrics - accumulated during a batch run
let sessionMetrics: AiCallMetrics = {
    normalize: 0,
    serving: 0,
    ambiguous: 0,
    produce: 0,
    parse: 0,
    simplify: 0,
    nutrition: 0,
    cache_validate: 0,
    suggest: 0,
    total: 0,
    skippedByGate: 0,
    cacheHits: 0,
};

/**
 * Get current AI call metrics for the session
 */
export function getAiCallMetrics(): AiCallMetrics {
    return { ...sessionMetrics };
}

/**
 * Reset AI call metrics for a new session
 */
export function resetAiCallMetrics(): void {
    sessionMetrics = {
        normalize: 0,
        serving: 0,
        ambiguous: 0,
        produce: 0,
        parse: 0,
        simplify: 0,
        nutrition: 0,
        cache_validate: 0,
        suggest: 0,
        total: 0,
        skippedByGate: 0,
        cacheHits: 0,
    };
}

/**
 * Increment the call counter for a specific purpose
 * Called automatically by callStructuredLlm on success
 */
export function incrementAiCall(purpose: StructuredLlmPurpose): void {
    sessionMetrics[purpose]++;
    sessionMetrics.total++;
}

/**
 * Record that an LLM call was skipped by the normalize gate
 */
export function incrementSkippedByGate(): void {
    sessionMetrics.skippedByGate++;
}

/**
 * Record a cache hit (no pipeline run needed)
 */
export function incrementCacheHit(): void {
    sessionMetrics.cacheHits++;
}

/**
 * Get a summary string for logging
 */
export function getAiCallSummary(): string {
    const m = sessionMetrics;
    const totalIngredients = m.total + m.skippedByGate + m.cacheHits;
    const skipRate = totalIngredients > 0
        ? ((m.skippedByGate + m.cacheHits) / totalIngredients * 100).toFixed(1)
        : 0;

    return [
        `AI Call Summary:`,
        `  Total Ingredients: ${totalIngredients}`,
        `  Cache Hits: ${m.cacheHits}`,
        `  Gate Skipped: ${m.skippedByGate}`,
        `  LLM Calls: ${m.total}`,
        `    - Normalize: ${m.normalize}`,
        `    - Serving: ${m.serving}`,
        `    - Ambiguous: ${m.ambiguous}`,
        `    - Produce: ${m.produce}`,
        `    - Parse (Ollama): ${m.parse}`,
        `    - Simplify: ${m.simplify}`,
        `    - Nutrition: ${m.nutrition}`,
        `    - CacheValidate: ${m.cache_validate}`,
        `    - Suggest: ${m.suggest}`,
        `  Skip Rate: ${skipRate}%`,
    ].join('\n');
}
