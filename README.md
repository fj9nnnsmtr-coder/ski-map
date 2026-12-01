# Ski Map Studio

Build and run a ski resort on real terrain, with a low-poly, game-like look (in the spirit of Snowtopia).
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

## Playing

1. **Parking** — skiers arrive here in the morning (each parking holds 160 skiers a day).
2. **Lifts** — button lift, detachable chairlift or gondola: click the bottom station, then the top station.
3. **Pistes** — click points from the top of a lift downwards, `Enter` to finish. The run is curved through
   your points, and while drawing it is coloured by steepness with the share of green/blue/red/black.
4. **Ski rental** near the parking (skiers without equipment leave if there is none) and a **Restaurant**
   near a lift or piste end (hungry skiers lose happiness).

Skiers walk or skate up to 200 m between a parking, lift stations, piste starts/ends and buildings,
so keep those close. They pick runs that suit their level (beginner / intermediate / expert),
queue for lifts, eat, and go home around 16:30. The day summary appears at 17:15.

| Key | Action |
| --- | --- |
| `V` | Select: click a piste, lift or building to edit it, drag its white points to move it |
| `P` | Draw a piste |
| `L` | Place a chairlift (other lifts and buildings are in the left toolbar) |
| `R` | Rotate the building being placed or the selected building |
| `Space` | Pause / resume |
| `2` / `3` | Top-down map / 3D view |
| `⌘Z` / `⇧⌘Z` | Undo / redo |
| `Backspace` | Remove the last point while drawing, or delete the selected feature |
| `Esc` | Cancel drawing / deselect |

3D view: drag to orbit, right-drag to pan, scroll to zoom. 2D view: drag to pan, scroll to zoom.
Your resort is saved automatically in the browser; **Export** / **Import** save it as a JSON file.

## Code map

| File | What it does |
| --- | --- |
| `src/resorts.js` | Resort definitions (bounding box, tree line, start view) |
| `src/terrain.js` | Downloads and decodes elevation tiles; placeholder terrain; height lookups |
| `src/terrainMesh.js` | Terrain mesh and stylised shader (snow, rock, forest, contours), side walls, trees |
| `src/pistes.js` | Curved piste paths, steepness profile, piste ribbons |
| `src/lifts.js` | Lift types, line layout (pylons, cable loop), station/pylon/carrier models |
| `src/buildings.js` | Parking, restaurant and ski rental models |
| `src/features.js` | Builds and caches the 3D objects for every feature |
| `src/game.js` | Moving lift carriers |
| `src/sim.js` | Skier simulation, game clock and day stats |
| `src/viewport.js` | Renderer, 2D/3D cameras and controls, picking |
| `src/store.js` | Resort document, undo/redo, autosave |
| `src/panel.js` | Right-hand panel |
| `src/main.js` | Wiring: tools, input, keyboard, top bar |

Elevation data: Terrain Tiles on AWS (Mapzen; SRTM, EU-DEM and other sources).
