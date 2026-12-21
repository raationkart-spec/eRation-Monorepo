import { revalidateTag, unstable_cache } from "next/cache";

export const CATALOG_CACHE_TAG = "catalog";

export const CATALOG_CACHE_HEADERS = {
  "Cache-Control": "public, s-maxage=60, stale-while-revalidate=300",
} as const;

export function revalidateCatalog(): void {
  try {
    revalidateTag(CATALOG_CACHE_TAG);
  } catch {
    // Ignore when called outside Next.js request/cache context (e.g. Vitest).
  }
}

export async function cachedCatalogQuery<T>(
  keyParts: string[],
  fn: () => Promise<T>,
  revalidate = 60
): Promise<T> {
  if (process.env.VITEST || process.env.NODE_ENV === "test") {
    return fn();
  }
  try {
    const cached = unstable_cache(fn, keyParts, {
      tags: [CATALOG_CACHE_TAG],
      revalidate,
    });
    return await cached();
  } catch {
    return fn();
  }
}
