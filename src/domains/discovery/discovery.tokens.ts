export const SEARCH_PROFILE_REPOSITORY = Symbol("SEARCH_PROFILE_REPOSITORY");
export const SEARCH_RUN_REPOSITORY = Symbol("SEARCH_RUN_REPOSITORY");
/** BullMQ queue that executes search runs (and receives scheduled-run jobs). */
export const SEARCH_RUNS_QUEUE = "search-runs";
/** Optional overrides for time and waiting (tests). Unbound in production, so defaults apply. */
export const DISCOVERY_CLOCK = Symbol("DISCOVERY_CLOCK");
export const DISCOVERY_SLEEP = Symbol("DISCOVERY_SLEEP");
/** Optional HTTP override for search adapters (tests). */
export const SEARCH_HTTP_FETCH = Symbol("SEARCH_HTTP_FETCH");
export const TARGET_SOURCE_REPOSITORY = Symbol("TARGET_SOURCE_REPOSITORY");
export const DIRECTED_RUN_REPOSITORY = Symbol("DIRECTED_RUN_REPOSITORY");
/** BullMQ queue for directed searches: source checks, runs and their schedules. */
export const DIRECTED_SEARCHES_QUEUE = "directed-searches";
