# Ski Map Studio

Design a ski resort on real terrain and view it in 2D or 3D, with a stylised, game-like look.
First resort: **Courchevel**.

## Run it

You need [Node.js](https://nodejs.org) 20.19+ (or 22.12+).

```bash
git clone https://github.com/fj9nnnsmtr-coder/ski-map.git
cd ski-map
npm install
npm run dev
```

Then open http://localhost:5173.

The terrain is downloaded when the app starts, from the public Terrain Tiles on AWS, for the area
set in `src/resorts.js` (about 11 × 11 km around Courchevel). If the download fails, placeholder
mountains are shown instead. Add `?placeholder` to the URL to force them.

## Using the studio

| Key | Action |
| --- | --- |
| `V` | Select: click a piste or lift to edit it, drag its white points to reshape |
| `P` | Piste: click points from the top of the run down, `Enter` or double-click to finish |
| `L` | Lift: click the bottom station, then the top station |
| `2` / `3` | Switch between the top-down map and the 3D view |
| `⌘Z` / `⇧⌘Z` | Undo / redo |
| `Backspace` | Remove the last point while drawing, or delete the selected feature |
| `Esc` | Cancel drawing / deselect |

3D view: drag to orbit, right-drag to pan, scroll to zoom. 2D view: drag to pan, scroll to zoom.

Your work is saved automatically in the browser. Use **Export** / **Import** to save it as a JSON file
(features are stored in longitude/latitude, so files stay valid if the terrain changes).

## Code map

| File | What it does |
| --- | --- |
| `src/resorts.js` | Resort definitions (bounding box, tree line, start view) |
| `src/terrain.js` | Downloads and decodes elevation tiles; placeholder terrain; height lookups |
| `src/terrainMesh.js` | Terrain mesh and stylised shader (snow, rock, forest, contours), side walls, trees |
| `src/features.js` | Pistes (draped ribbons) and lifts (stations, pylons, cable), stats |
| `src/viewport.js` | Renderer, 2D/3D cameras and controls, picking |
| `src/store.js` | Resort document, undo/redo, autosave |
| `src/panel.js` | Right-hand panel |
| `src/main.js` | Wiring: tools, input, keyboard, top bar |

Elevation data: Terrain Tiles on AWS (Mapzen; SRTM, EU-DEM and other sources).
