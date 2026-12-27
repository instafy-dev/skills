---
name: instafy-spatial
description: Build and refine private Spark and Three.js websites from Gaussian scans or GLBs, including guided tours, interactive exhibits and room layouts with Blender models.
routing_keywords: instafy-spatial, gaussian splat, room scan, spatial layout, place furniture, try some furniture, scanned room, .spz, gaussian ply, splat viewer, splat tour, spark renderer, .splat, guided 3d tour, 3d exhibit, 3d walkthrough, gaussian splatting
---

# Instafy Spatial

Use the layout editor for scans and manual placement. For a custom tour, exhibit or model
presentation, author a Spark and Three.js site. Both read one layout. Build and change
objects with `instafy-blender`. This skill cannot capture rooms, reconstruct photos or start AR.

## Getting started

1. Continue the relevant `sites/*/scene.json` and preserve its `experience/` pages. Ask only if ambiguous.
2. Keep inputs, copies and previews private. All space members can see workspace files. Never publish, tunnel or use external converters.
3. Reuse workspace files. Inspect unfamiliar scans. For manual edits or uploads in a personal space, open an editable layout. Choose **+ → Room scan** or **3D model**, then select a model, press **Place** and tap the floor. Use **Align floor** for corrections. Otherwise open read-only.
4. Say what loaded and whether scale is known. Offer one useful edit. No account connection or API key is required.

## Create and open

Run from the workspace root with Node 22.15+ and npm. The CLI caches its pinned renderer
on first use and prints JSON. Quote paths and choose a new short folder once. Omit missing inputs.
For a custom site, run only `create` here, then follow **Author a site**.

```sh
node .agents/skills/instafy-spatial/spatial.mjs create sites/studio --title "Studio" --room scans/studio.spz --model stool.glb
cd sites/studio
instafy preview open --title "Studio" --serve-cmd "node ../../.agents/skills/instafy-spatial/spatial.mjs serve . --port {port}" --start --no-thumbnail --json
```

For editing, append `--edit` **inside** the serve command, after `{port}`. This lets **every preview viewer**
upload and change the layout. In a shared space keep the default read-only mode and make requested edits
in chat. Check the returned status is `live` and `restartable` is true. Reopen with the same folder and
command. Use the private card. Never paste the host. Full 3D needs WebGL 2.

Keep the preview live. Test replacements locally before closing it. If access expires,
report the last verified result and reuse the files next turn. Avoid repeated retries or
requesting a sign-in based on a preview error alone.

Before and after placing furniture, run `node .agents/skills/instafy-spatial/spatial.mjs check sites/studio --editor --chat`.
Open the screenshot. Check the room, location and floor contact. Never infer placement from
a blank frame. If needed, ask the person to tap **Place** or specify a position.

## Prepare a scan

```sh
tool=.agents/skills/instafy-spatial/spatial.mjs
node "$tool" inspect scans/room.spz
# For classic 32-byte .splat files only, preserve the original and choose a new output
node "$tool" prepare scans/room.splat room.spz --count 800000
```

`inspect` reports bounds, `upHint` and sometimes an `opening` view and `floorHint`.
For a new room without calibration, try that floor with `--floor` and the matching `--up`.
Never use extreme bounds as the floor. Check the image. A ceiling can look like a floor.
For another axis rerun `inspect` with `--up`. Preserve existing and explicit alignment.

The editor accepts SPZ or Gaussian PLY. Only `prepare` fetches the optional PlayCanvas tool.
It reduces classic .splat files up to 64 MiB to at most the requested count (default one million),
losing detail. Pass its `upHint` to `create --up` because SPZ alone can't tell you the source orientation.

## Author a site

Generate the starter once. Edit only `experience/index.html`, `style.css` and `main.js`.
The private server serves those files, the managed viewer modules, dependencies, scene and
active assets. Preserve the editor, skill and model IDs. See [authoring examples](references/authoring.md).

```sh
tool=.agents/skills/instafy-spatial/spatial.mjs
node "$tool" site sites/studio
# First inspect the view in a short chat frame
node "$tool" check sites/studio --chat
# After customization, check desktop and tall phone, then individual stops
node "$tool" check sites/studio
node "$tool" check sites/studio --view 2 --chat
```

`check` uses a temporary local port. By default it checks desktop and tall phone.
`--chat` checks a 360 × 415 Studio frame. Open the private screenshots. Check for inversion,
obstructions, holes, floating models and clipped labels. Correct alignment or camera poses
and check again. Put the clearest verified view first. If captures fail, arrive late or
cannot be inspected, say what remains unverified.

```sh
cd sites/studio
instafy preview open --title "Studio" --serve-cmd "node ../../.agents/skills/instafy-spatial/spatial.mjs serve . --site --port {port}" --start --no-thumbnail --json
```

For a long build, open the first useful, visually checked view early. Say what is ready and
what remains. Keep improving the same site. Use the same live and restart checks as for
the editor. `--site` is view-only. Omit it for the editor. Model and alignment edits refresh
live. Reload the page after changing authored code.
Preserve existing customizations on follow-ups. A 0.4 viewer can serve a site but lacks
automatic framing and `stage.modelGroup`. Before relying on these, follow **Update an existing viewer**.

## Follow-up edits

Run `show` first. In edit mode the preview writes selection and poses into this layout, so “move this”
uses `selected`. In read-only mode picking is local. With multiple instances confirm the ID before
editing, even if an old selection is saved. The viewer can orbit. For “right”, clarify the direction
if the axis is unclear. Use the actual ID. Reread on conflict. Never replace a folder to update
a layout. Examples below are alternatives, each from the workspace root.

```sh
tool=.agents/skills/instafy-spatial/spatial.mjs
node "$tool" show sites/studio
node "$tool" room sites/studio scans/studio.spz --up y --floor -1.4 --scale 1
node "$tool" align sites/studio --up -y --floor 0 --scale 0.5
node "$tool" add sites/studio lamp.glb --x 0.8 --z -1
node "$tool" select sites/studio m-0123456789ab
node "$tool" move sites/studio selected --x 0.35 --z -0.5 --yaw 30 --scale 1.1
node "$tool" remove sites/studio selected
```

- One scan per layout. `room` adds the first scan. For another room create another layout.
- World Y is up. X and Z locate each object's base centre on the floor in metres. Positive yaw rotates around +Y in degrees. Changes are absolute. For “30 cm along X” add 0.30 to the current X. The model scale is a uniform multiplier. Use `replace` after a Blender revision to preserve ID and pose.
- Room `up` accepts `y`, `-y`, `z` or `-z`. New imports estimate the Y direction when detail is concentrated at one end. Otherwise SPZ uses `y` and PLY uses `-y`. Supply `--up` to override. Floor is height along that up axis in source units before scaling. Room scale means metres per scan unit. Use `--room-scale` at creation. Use a known reference length to calibrate. Report placement as approximate without one. A splat has no reliable collision surface. Do not promise clearances, occlusion or physical fit.
- `show` after edits to verify the result. The preview refreshes automatically. Direct edits write to the current machine. Check that the normal workspace save includes the layout before promising it will survive machine replacement. Removal detaches instances and preserves source files.
- Accept standard SPZ v2–4 without extensions or LOD, or binary little-endian Gaussian PLY, up to 1 million splats and 20 MiB. Use up to 12 static self-contained triangle GLBs, each up to 12 MiB, with simple materials and no textures, external references, compression, rigs or animation. Ask for a compatible export if needed. Prefer small scans for phones.

## Change an object or see it in AR

For a new object, have `instafy-blender` build it at the requested dimensions with `placement`
for floor contact. Use `add` with its root GLB at instance scale 1. Check width, depth and height
from `bounds.max - bounds.min` in X, Z, Y order. Placed lengths equal file lengths times
`model.scale`. If scale differs from 1, clarify which size to change before an absolute resize.

1. For a placed object, run `node "$tool" source sites/studio selected` or use the requested ID.
   The result identifies a whole instance. It checks the saved asset against GLBs at the workspace
   root by bytes. For edits, on `missing` ask for the editable original. On `ambiguous` or `limit`, confirm
   the intended save and repeat with `--glb table.glb`. Never rely on a display name.
2. For shape or material edits, follow `instafy-blender` with the matched `glb`. Verify its trusted
   scene record and Blender file before revising. Use named parts and save a new version.
   Run `node "$tool" replace sites/studio MODEL_ID table-v2.glb --expect TOKEN` with the original
   `model.id` and `expect` from step 1. This keeps placement and changes only that copy. If the
   layout or source changed, stop and check again with the person. Verify the result with
   `node "$tool" source sites/studio MODEL_ID --glb table-v2.glb`.
3. For AR, give the latest verified GLB path in single backticks, e.g. `table-v2.glb`. For an
   upload without a root match, use the layout folder followed by `model.url`. On supported
   phones the person taps **View in AR** in Instafy. It opens the object at the file's scale,
   independent of the room and placement. If `model.scale` differs from 1, explain the difference
   and confirm the intended dimensions before offering an actual-size preview.

## Update an existing viewer

For a requested viewer upgrade, return to the chat that owns the site. Check that the current
layout has been saved in History. Run `node "$tool" plan sites/studio` from the workspace root.
Show the proposed files and any local edits. Leave conflicts and layouts without a trusted
`.template.json` untouched. Never invent that file. If the CLI lacks this feature, keep the existing viewer.

After approval of a ready plan, run `node "$tool" apply sites/studio PLAN_ID` with that exact
plan ID. On an interrupted update, check that the writer has stopped, review the recovery with
the owner and use `node "$tool" recover sites/studio PLAN_ID` to restore the previous files.
Plan again after recovery. Reopen the preview and verify the saved layout and poses. After
an upgrade, `align` with the existing `--up` can add a missing opening view when requested.
An upgrade leaves the authored files under `experience/` unchanged.
