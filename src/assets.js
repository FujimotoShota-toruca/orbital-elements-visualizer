// Carry the HTML release version through to bundled images and geographic data.
const releaseQuery = new URL(import.meta.url).search;

export function bundledAsset(filename) {
  const url = new URL(`../assets/${filename}`, import.meta.url);
  url.search = releaseQuery;
  return url;
}
