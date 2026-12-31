function optionFamily(kind: string) {
  return kind === "coordinate-updates"
    ? "coordinate"
    : kind === "preserve-compatibility" || kind === "consider-adapter"
      ? "compatibility"
      : kind;
}

/** Score distinct action families, but count repeated identical options as duplicates. */
export function scoreOptions(kinds: string[], required: string[], optional: string[]) {
  const seen = new Set<string>(),
    families = new Set<string>();
  let duplicates = 0;
  for (const kind of kinds) {
    if (seen.has(kind)) duplicates++;
    seen.add(kind);
    families.add(optionFamily(kind));
  }
  const allowed = new Set([...required, ...optional]);
  const actions = [...families];
  const tp = actions.filter((action) => allowed.has(action)).length;
  const fp = actions.filter((action) => !allowed.has(action)).length + duplicates;
  const fn = required.filter((action) => !families.has(action)).length;
  const equivalentVariants = Number(seen.has("preserve-compatibility") && seen.has("consider-adapter"));
  return { actions, tp, fp, fn, duplicates, equivalentVariants };
}
