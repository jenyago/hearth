/**
 * Basemap choice. CARTO's dark tiles need a free API key (VITE_CARTO_KEY);
 * without one the map falls back to OpenStreetMap, darkened with a CSS filter.
 */
export interface Tiles {
  url: string;
  attribution: string;
  maxNativeZoom: number;
  className: string;
}

const OSM = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';
const CARTO = '&copy; <a href="https://carto.com/attributions">CARTO</a>';

export function basemap(cartoKey: string | undefined): Tiles {
  if (cartoKey) {
    return {
      url: `https://basemaps.cartocdn.com/rastertiles/dark_all/{z}/{x}/{y}{r}.png?key=${encodeURIComponent(cartoKey)}`,
      attribution: `${OSM}, ${CARTO}`,
      maxNativeZoom: 18,
      className: "",
    };
  }
  return {
    url: "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
    attribution: OSM,
    maxNativeZoom: 19,
    className: "tiles-darkened",
  };
}
