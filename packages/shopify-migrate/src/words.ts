/**
 * Counted words for the screens: "1 row", "3 rows", "1 variant has", "2
 * variants have". Every note, set-aside reason and issue message is read by
 * a store owner, and "3 row(s)" reads like a machine wrote it (the studio's
 * import demo had to rewrite them after the fact; now they leave here right).
 */

/** `n` and the noun, singular for exactly one: plural(1, "row") is "1 row", plural(2, "row") "2 rows". */
export function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** The verb that agrees with `n`: verb(1, "has", "have") is "has". */
export function verb(n: number, one: string, many: string): string {
  return n === 1 ? one : many;
}
