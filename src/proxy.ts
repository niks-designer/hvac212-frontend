import { NextRequest, NextResponse } from "next/server";

const REDIRECT_API =
    "https://nextjs212hvac.wpenginepowered.com/wp-json/hvac/v1/redirects";

// Redirect rules change rarely. They are cached in memory per server instance
// and refreshed in the background, so a request never waits on WordPress.
// A changed redirect can take up to REDIRECT_TTL_MS to apply.
const REDIRECT_TTL_MS = 5 * 60 * 1000;
const REDIRECT_TIMEOUT_MS = 2500;

interface RedirectRule {
    source: string;
    destination: string;
    status: number;
    regex: boolean;
}

let cachedRules: RedirectRule[] | null = null;
let cachedAt = 0;
let inflight: Promise<void> | null = null;

async function fetchRedirects(): Promise<RedirectRule[] | null> {
    try {
        const response = await fetch(REDIRECT_API, {
            cache: "no-store",
            signal: AbortSignal.timeout(REDIRECT_TIMEOUT_MS),
        });

        if (!response.ok) {
            console.error("Redirect API error:", response.status);

            return null;
        }

        const data = await response.json();

        return Array.isArray(data) ? data : [];
    } catch (error) {
        console.error("Redirect API fetch failed:", error);

        return null;
    }
}

function refreshRedirects(): Promise<void> {
    if (!inflight) {
        inflight = fetchRedirects()
            .then((rules) => {
                // On failure keep serving the previous rules.
                if (rules) {
                    cachedRules = rules;
                    cachedAt = Date.now();
                }
            })
            .finally(() => {
                inflight = null;
            });
    }

    return inflight;
}

async function getRedirects(): Promise<RedirectRule[]> {
    if (cachedRules === null) {
        // First request on this instance: wait once.
        await refreshRedirects();

        return cachedRules ?? [];
    }

    if (Date.now() - cachedAt > REDIRECT_TTL_MS) {
        // Stale: serve current rules immediately, refresh in the background.
        void refreshRedirects();
    }

    return cachedRules;
}

function isRscRequest(request: NextRequest): boolean {
    const { headers, nextUrl } = request;

    return (
        headers.has("rsc") ||
        headers.has("next-router-prefetch") ||
        headers.has("next-router-state-tree") ||
        headers.has("next-router-segment-prefetch") ||
        nextUrl.searchParams.has("_rsc")
    );
}

export async function proxy(request: NextRequest) {
    const pathname = request.nextUrl.pathname;

    const redirects = await getRedirects();

    const redirect = redirects.find((item) => item.source === pathname);

    if (!redirect) {
        const response = NextResponse.next();

        // The CDN in front of this app ignores query strings and the Vary
        // header, so Next.js data requests (client navigation / prefetch:
        // "?_rsc=" + "RSC: 1" header) would be stored under the normal page
        // URL and later served to visitors instead of the HTML page. Keep
        // those requests out of the shared cache. Normal HTML stays cached.
        if (isRscRequest(request)) {
            response.headers.set("Cache-Control", "private, no-store, max-age=0");
        }

        return response;
    }

    const destination = new URL(redirect.destination, request.url);

    return NextResponse.redirect(destination, redirect.status || 301);
}

export const config = {
    matcher: ["/((?!api|_next/static|_next/image|favicon.ico).*)"],
};
