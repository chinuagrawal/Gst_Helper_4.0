let directoryPromise;

export function prepareHSNDirectory(data) {
  const entries = [...(data.goods || []), ...(data.services || [])]
    .filter(([code]) => /^\d{4}(?:\d{2}){0,2}$/.test(code))
    .map(([code, descriptions]) => ({ code, description: descriptions.join(' / ') }));
  return { source: data.source, entries, byCode: new Map(entries.map(item => [item.code, item])) };
}

export function loadHSNDirectory() {
  if (!directoryPromise) {
    directoryPromise = fetch(`${import.meta.env.BASE_URL}data/hsn_sac.json`)
      .then(response => {
        if (!response.ok) throw new Error('HSN directory could not be loaded.');
        return response.json();
      })
      .then(prepareHSNDirectory)
      .catch(error => { directoryPromise = null; throw error; });
  }
  return directoryPromise;
}

export function searchHSN(directory, query, limit = 12) {
  const term = String(query || '').trim().toLowerCase();
  if (term.length < 2) return [];
  const matches = [];
  const words = term.split(/\s+/);
  for (const item of directory?.entries || []) {
    const description = item.description.toLowerCase();
    const rank = item.code === term ? 0 : item.code.startsWith(term) ? 1
      : description.startsWith(term) ? 2 : words.every(word => description.includes(word)) ? 3 : 4;
    if (rank < 4) matches.push({ ...item, rank });
  }
  return matches.sort((a, b) => a.rank - b.rank || a.code.length - b.code.length || a.code.localeCompare(b.code)).slice(0, limit);
}
