---
name: instafy-spatial
description: Build and refine private Spark and Three.js websites from Gaussian scans or GLBs, including guided tours, interactive exhibits and room layouts with Blender models.
routing_keywords: instafy-spatial, gaussian splat, room scan, spatial layout, place furniture, try some furniture, scanned room, .spz, gaussian ply, splat viewer, splat tour, spark renderer, .splat, guided 3d tour, 3d exhibit, 3d walkthrough, gaussian splatting
---

# Instafy Spatial

Choose the output the person asked for. Use the **layout editor** for uploading a scan and placing
models by hand. For a tailored walkthrough, exhibit, model presentation or other spatial website,
**author the site** using Spark and Three.js. Both read the same layout. Shape the page and interactions
to the request. Use `instafy-blender` to build or change an object. This skill doesn't capture rooms,
reconstruct photos, open a camera or start a live AR session.

## Getting started

1. Check for an existing layout in `sites/*/scene.json` and authored files in its `experience/` folder. Continue it when the person asks for another change. Ask which one only when unclear.
2. Use a private space. A layout and all copies of its inputs are workspace files visible to space members. Keep scans private. Never publish the site, use a public tunnel or send the files to external conversion services.
3. Use the requested files already in the space. Inspect unfamiliar scans before building a view. If the person wants to upload a scan or arrange items directly in a personal space, open an editable layout. They can choose **+ → Room scan** or **3D model**, then select a model, press **Place** and tap the floor. Use **Align floor** if the floor or up axis looks wrong. If they only want to view a layout, open it read-only.
4. Confirm what actually loaded, mention any unknown scale and offer one useful next edit. No account connection or API key is required.

## Create and open

Run from the workspace root with Node 22.15+ and npm. Run the CLI directly. It installs its pinned renderer on first use in the project cache or the local home cache. Skip any separate npm install. It prints the resulting layout as JSON.
Choose a new short folder name once. Quote file paths. Omit `--room` or `--model` for files still to be added.
Use an empty layout only for uploads or a page where your code supplies the scene.
For a custom site, run just the creation command here, then follow **Author a site** below.

```sh
node .agents/skills/instafy-spatial/spatial.mjs create sites/studio --title "Studio" --room scans/studio.spz --model stool.glb
cd sites/studio
instafy preview open --title "Studio" --serve-cmd "node ../../.agents/skills/instafy-spatial/spatial.mjs serve . --port {port}" --start --no-thumbnail --json
```

For editing, append `--edit` **inside** the serve command, after `{port}`. This lets **every preview viewer**
upload and change the layout. In a shared space keep the default read-only mode and make requested edits
in chat. Check the returned status is `live` and `restartable` is true. Reopen with the same folder and
command. Use the private card. Never paste the host. Full 3D needs WebGL 2.

Keep the working preview open while editing. If switching modes requires closing it, check
the replacement locally first. If preview access for this turn expires, leave existing files
and previews in place. Report the last verified result and reuse the files next turn. Avoid
repeated retries or asking the person to sign in again based on a preview error alone.

## Prepare a scan

```sh
tool=.agents/skills/instafy-spatial/spatial.mjs
node "$tool" inspect scans/room.spz
# For classic 32-byte .splat files only, preserve the original and choose a new output
node "$tool" prepare scans/room.splat room.spz --count 800000
```

`inspect` returns count, bounds, format, an up-axis hint and, when possible, an estimated
`opening` view. Inspect the image before trusting the guess. Only `prepare` needs the optional
PlayCanvas tool, fetched by npm on first conversion.
Use a classic .splat file already in the workspace. The editor's file picker only imports SPZ or Gaussian PLY directly. The converter reduces .splat files up to 64 MiB to at most the requested count (default one million)
and writes SPZ locally. Reduction loses detail. Use the conversion result's `upHint` with `create --up`
because the output extension alone can't tell you the source orientation.

## Author a site

From the workspace root, use a new layout as above or an existing compatible one. Generate the
starter once. It preserves the editor, assets and model IDs. Edit the site's own `experience/index.html`,
`style.css` and `main.js` in place. Leave the installed skill and managed viewer files such as
`stage.js` untouched. The private server serves only these three
authored files, the shared stage and client, pinned modules, scene and active assets. See
[authoring examples](references/authoring.md) for cameras, navigation, lighting and shadows.

```sh
tool=.agents/skills/instafy-spatial/spatial.mjs
node "$tool" site sites/studio
# First inspect the view in a short chat frame
node "$tool" check sites/studio --chat
# After customization, check desktop and tall phone, then individual stops
node "$tool" check sites/studio
node "$tool" check sites/studio --view 2 --chat
```

`check` uses Instafy's local preview checker on a temporary port. The default checks desktop
and tall phone. `--chat` checks the same site in a 360 × 415 frame like Studio on a phone.
Open the returned screenshot paths with the available image viewer. A successful exit
alone can't establish visual quality. Look for an inverted scan, an obstructed camera, holes,
floating objects and clipped labels. Try the up axis, floor, or camera poses that address what
you see. Check again and put the clearest verified view first. If screenshots are unavailable,
late, or impossible to inspect, say what remains unverified. Keep captures private.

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
