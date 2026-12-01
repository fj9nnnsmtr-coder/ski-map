// Resort definitions. bbox is in WGS84 degrees; the terrain is loaded for this box.
export const RESORTS = {
  courchevel: {
    id: 'courchevel',
    name: 'Courchevel',
    bbox: { n: 45.46, s: 45.36, w: 6.56, e: 6.70 },
    zoom: 13,          // elevation tile zoom (~13 m per source pixel here)
    grid: 512,         // downloaded heightmap resolution (grid x grid), ~21 m per cell
    gameGrid: 160,     // low-poly game terrain, ~70 m facets
    treeline: 2050,    // metres; forests fade out around this altitude
    start: { lon: 6.634, lat: 45.405 }, // initial camera target (Courchevel 1850 area)
    view3d: 'north',   // slopes mostly face north, so look at them from the north
  },
};
