/**
 * Shared caching helpers for WordPress fetches (ISR + on-demand revalidation).
 *
 * Every WordPress response is cached by Next.js and tagged. WordPress calls
 * POST /api/revalidate with these tags when content changes.
 *
 * Tags:
 *   wp            every WordPress response (use to refresh the whole site)
 *   page:{slug}   one page (hvac/v1/page/{slug})
 *   site          settings + menus (hvac/v1/site) - used by every page's layout
 *   menus         mega menus
 *   posts / pages post and page lists
 */

/** Safety net only: pages are normally refreshed on demand within seconds. */
export const WP_REVALIDATE_SECONDS = 3600;

export class WpHttpError extends Error {
    status: number;

    constructor(path: string, status: number, statusText: string) {
        super(`Failed to fetch ${path}: ${status} ${statusText}`);
        this.name = "WpHttpError";
        this.status = status;
    }
}

export function getCacheTags(path: string): string[] {
    const clean = path.replace(/^\/+/, "");
    const tags = ["wp"];

    if (clean.startsWith("hvac/v1/page/")) {
        const slug = clean.slice("hvac/v1/page/".length).split("?")[0];
        tags.push(`page:${slug}`);
    } else if (clean.startsWith("hvac/v1/site")) {
        tags.push("site");
    } else if (clean.startsWith("hvac/v1/mega-menu")) {
        tags.push("menus");
    } else if (clean.startsWith("wp/v2/posts")) {
        tags.push("posts");
    } else if (clean.startsWith("wp/v2/pages")) {
        tags.push("pages");
    }

    return tags;
}

const RETRY_ATTEMPTS = 5;
const RETRYABLE_STATUS = new Set([408, 425, 429, 500, 502, 503, 504]);

function sleep(ms: number) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * fetch() with retries for WordPress. WP Engine rate-limits (429) and
 * sometimes times out (504) when many pages are built at once, so transient
 * failures are retried with exponential backoff before giving up.
 */
export async function fetchWithRetry(
    url: string,
    init: RequestInit & { next?: { revalidate?: number | false; tags?: string[] } }
): Promise<Response> {
    let lastError: unknown;

    for (let attempt = 0; attempt < RETRY_ATTEMPTS; attempt++) {
        try {
            const response = await fetch(url, {
                ...init,
                signal: AbortSignal.timeout(20000),
            });

            if (!RETRYABLE_STATUS.has(response.status)) {
                return response;
            }

            lastError = new Error(`HTTP ${response.status}`);

            if (attempt === RETRY_ATTEMPTS - 1) {
                return response;
            }

            const retryAfter = Number(response.headers.get("retry-after"));
            const wait =
                Number.isFinite(retryAfter) && retryAfter > 0
                    ? Math.min(retryAfter * 1000, 10000)
                    : 0;

            await sleep(Math.max(wait, 500 * 2 ** attempt + Math.random() * 300));
        } catch (error) {
            lastError = error;

            if (attempt === RETRY_ATTEMPTS - 1) {
                throw error;
            }

            await sleep(500 * 2 ** attempt + Math.random() * 300);
        }
    }

    throw lastError;
}
