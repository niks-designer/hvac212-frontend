import { createHash, timingSafeEqual } from "node:crypto";
import { revalidatePath, revalidateTag } from "next/cache";
import { NextRequest, NextResponse } from "next/server";

/**
 * On-demand revalidation, called by WordPress when content changes.
 *
 *   POST /api/revalidate
 *   Header: x-revalidate-secret: <REVALIDATE_SECRET>
 *   Body:   { "tags": ["page:home", "site"], "paths": ["/hvac-repair/"] }
 *           { "all": true }   // refresh every WordPress-backed page
 *
 * Env vars (WP Engine > Headless app > Variables, then rebuild):
 *   REVALIDATE_SECRET        required (the route refuses requests without it)
 *   WPE_PURGE_WEBHOOK_URL    optional: the app's "Purge cache" webhook, called
 *                            after revalidation so the CDN copy is cleared too
 */

const MAX_ITEMS = 50;
const TAG_PATTERN = /^[A-Za-z0-9:_.-]{1,100}$/;
const PATH_PATTERN = /^\/[A-Za-z0-9\-_./]{0,200}$/;

function secretsMatch(provided: string, expected: string): boolean {
    const a = createHash("sha256").update(provided).digest();
    const b = createHash("sha256").update(expected).digest();

    return timingSafeEqual(a, b);
}

function cleanList(value: unknown, pattern: RegExp): string[] | null {
    if (value === undefined) {
        return [];
    }

    if (!Array.isArray(value) || value.length > MAX_ITEMS) {
        return null;
    }

    const items = value.filter(
        (item): item is string => typeof item === "string" && pattern.test(item)
    );

    return items.length === value.length ? Array.from(new Set(items)) : null;
}

export async function POST(request: NextRequest) {
    const expected = process.env.REVALIDATE_SECRET;

    if (!expected) {
        return NextResponse.json(
            { error: "REVALIDATE_SECRET is not configured" },
            { status: 500 }
        );
    }

    const provided = request.headers.get("x-revalidate-secret") ?? "";

    if (!secretsMatch(provided, expected)) {
        return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    let body: { tags?: unknown; paths?: unknown; all?: unknown };

    try {
        body = await request.json();
    } catch {
        return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
    }

    const tags = cleanList(body?.tags, TAG_PATTERN);
    const paths = cleanList(body?.paths, PATH_PATTERN);

    if (tags === null || paths === null) {
        return NextResponse.json(
            { error: "Invalid tags or paths" },
            { status: 400 }
        );
    }

    if (body?.all === true) {
        tags.push("wp");
    }

    if (tags.length === 0 && paths.length === 0) {
        return NextResponse.json({ error: "Nothing to revalidate" }, { status: 400 });
    }

    // expire: 0 = content is treated as expired immediately, so the next
    // visitor gets fresh content (webhook semantics in Next.js 16).
    for (const tag of tags) {
        revalidateTag(tag, { expire: 0 });
    }

    for (const path of paths) {
        revalidatePath(path);
    }

    let edgePurge: "skipped" | "ok" | "failed" = "skipped";
    const purgeUrl = process.env.WPE_PURGE_WEBHOOK_URL;

    if (purgeUrl) {
        try {
            const response = await fetch(purgeUrl, {
                method: "POST",
                signal: AbortSignal.timeout(5000),
            });

            edgePurge = response.ok ? "ok" : "failed";
        } catch {
            edgePurge = "failed";
        }
    }

    return NextResponse.json({ revalidated: true, tags, paths, edgePurge });
}
