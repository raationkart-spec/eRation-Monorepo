/** Compare dotted numeric versions ("1.2.10" > "1.2.9"). Missing parts count as 0; junk parts as 0. */
export function compareVersions(a: string, b: string): number {
  const pa = String(a).split(".").map((n) => parseInt(n, 10) || 0);
  const pb = String(b).split(".").map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d < 0 ? -1 : 1;
  }
  return 0;
}

export function isBelowMinimum(installed: string, minimum: string | null | undefined): boolean {
  return !!minimum && compareVersions(installed, minimum) < 0;
}
