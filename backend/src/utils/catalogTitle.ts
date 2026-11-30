export function normalizeCatalogTitle(title: string) {
  return title
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\b(edition|deluxe)\b/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

export function deduplicateByGameIdentity<T>(
  items: readonly T[],
  getId: (item: T) => string,
  getTitle: (item: T) => string,
): T[] {
  const seenIds = new Set<string>()
  const seenTitles = new Set<string>()
  const unique: T[] = []

  for (const item of items) {
    const id = getId(item).trim()
    const title = normalizeCatalogTitle(getTitle(item))
    if ((id && seenIds.has(id)) || (title && seenTitles.has(title))) continue

    if (id) seenIds.add(id)
    if (title) seenTitles.add(title)
    unique.push(item)
  }

  return unique
}
