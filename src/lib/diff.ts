/** Zeilen-Diff (LCS) für die Vorschau: " " gleich, "+" neu, "-" entfernt. */
export function lineDiff(a: string, b: string): { t: " " | "+" | "-"; s: string }[] {
  const A = a.replace(/\r/g, "").split("\n"), B = b.replace(/\r/g, "").split("\n");
  const m = A.length, n = B.length;
  const L: number[][] = Array.from({ length: m + 1 }, () => Array(n + 1).fill(0));
  for (let i = m - 1; i >= 0; i--) for (let j = n - 1; j >= 0; j--) L[i][j] = A[i] === B[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const out: { t: " " | "+" | "-"; s: string }[] = [];
  let i = 0, j = 0;
  while (i < m && j < n) {
    if (A[i] === B[j]) { out.push({ t: " ", s: A[i] }); i++; j++; }
    else if (L[i + 1][j] >= L[i][j + 1]) out.push({ t: "-", s: A[i++] });
    else out.push({ t: "+", s: B[j++] });
  }
  while (i < m) out.push({ t: "-", s: A[i++] });
  while (j < n) out.push({ t: "+", s: B[j++] });
  return out;
}
