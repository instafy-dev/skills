# Spatial

Build a private interactive website from a Gaussian scan, Blender models or both. Ask for
a guided exhibit, a walkthrough, or a model presentation. For hands-on placement, use the
room editor. Both views use the same saved assets and layout. The agent can change the
page and camera views independently of the models. The browser renders with
[Spark](https://sparkjs.dev/) and [Three.js](https://threejs.org/).

## Try it in a personal space

```text
/skills import https://github.com/instafy-dev/skills/tree/main/packs/spatial/.agents/skills/instafy-spatial
```

For a custom website, try “Make a short guided visit through this exhibit scan. Pick two
clear viewpoints and check both on a phone-sized screen.” Follow up with “Add a caption to
each stop and let me see the detail first.” The agent can inspect its own rendered views
when the machine provides the preview checker and image viewing.

In a new guided tour with at least two stops, choose **Present** in Studio. People
with access can follow as you switch stops. They can look around and zoom on
their own screens. Presenting leaves the saved layout and edit permissions alone.

For the room editor, ask “Open an editable room layout for me. I have a scan and a Blender model.”

1. Open the private preview. Use **Add a file** or **+** and choose a room scan. Add a GLB the same way. You can also ask for a Blender model already in the space by name.
2. The editor estimates an opening angle and the up direction from the scan when possible. Orbit with one finger and pinch to zoom. Choose **Align floor** to set the up axis, floor height and scale. The floor grid helps line up the scan.
3. Pick the object, choose **Place** and tap the floor. Turn it in 15° steps or use exact values. Try “Rotate this another 30 degrees” in chat. For a model created in this space, try “Round the corners and make the legs dark green. Leave it where it is.” Keep the original GLB at the top level of the space with its editable Blender files. Spatial checks which copy you selected and keeps its placement when replacing the model.

The editor retries interrupted layout checks automatically. When the connection returns,
it clears the error and keeps your draft if the layout has not changed.

The editor and new starter pages show soft contact shadows beneath supported models.
Choose **View controls → Contact shadows** to hide them in the editor without changing
the saved layout. The shadows assume a flat floor and can overlap scanned furniture.
An existing custom page can [opt in](.agents/skills/instafy-spatial/references/authoring.md#compose-a-scene).

Use scans you have permission to bring into the space. The preview defaults to view-only. Direct editing lets anyone who can open the preview change the layout and upload files. Keep this mode for personal spaces. Files and prior copies remain in the workspace after removing a model from the layout. On current hosted machines Instafy batches changes for the next workspace save. Allow a few seconds after editing before stopping the machine. On other installations changes stay in local files.

## What fits

| Input | Supported |
| --- | --- |
| Room | One Gaussian SPZ v2–4 without extensions or LOD, or binary little-endian Gaussian PLY including packed SuperSplat. Up to 20 MiB and 1 million splats. |
| Model | Up to 12 static, self-contained Blender GLBs with simple materials. Up to 12 MiB each. Export without textures, animation or compression. |
| Layout | Up to 256 MiB and 256 saved source copies including prior versions. A browser with WebGL 2 is required for 3D. Use smaller scans on phones. |

An existing classic 32-byte `.splat` file in the space can be prepared separately with
`prepare` before importing the result. The editor accepts SPZ or Gaussian PLY directly.
The optional conversion downloads a pinned PlayCanvas tool through npm on first use and
can reduce scans up to 64 MiB. Keep the original, as reducing the count can lose detail.

A regular point cloud, video or photo needs reconstruction before import. Room scale and floor position require a known reference for accurate placement. The scene is a visual approximation. It does not detect obstacles, measure clearances or launch live AR.

When a scan contains a broad, dense layer near the bottom, `inspect` and `prepare` suggest
a `floorHint` in scan units along `upHint`. For another orientation, run `inspect` with
`--up` and the desired axis. Check that the floor grid meets the boards and that the base
of each model is visible. The hint can pick a ceiling in an inverted scan. It never sets
the floor or changes a saved layout.

## Development

Use Node 22.15+ with npm. The CLI reuses the renderer across turns in the project cache (`INSTAFY_CACHE_DIR`) when available. It uses the home cache otherwise. A change to either `package.json` or `package-lock.json` selects a new install. A cold machine rebuilds the cache on first use. For a local checkout, you can install the dependencies in the skill instead. From this pack directory run

```sh
skill=.agents/skills/instafy-spatial
npm ci --prefix "$skill" --ignore-scripts
node --test tests/*.test.mjs
node "$skill/spatial.mjs" create sites/studio
node "$skill/spatial.mjs" serve sites/studio --port 5145 --edit
```

Open the [local layout](http://127.0.0.1:5145/). Check both upload orders, move the model, reload and verify its pose. While the preview is open run `node .agents/skills/instafy-spatial/spatial.mjs move sites/studio selected --yaw 45` in another terminal. Verify the turn appears without reloading. Orbit the camera and move the model slightly. The view should stay put. Move it beyond the frame and check that the model comes back into view. See [the agent guide](.agents/skills/instafy-spatial/SKILL.md) for private preview and command details.

## Custom sites

Run these commands from the same directory as before with a saved layout. The `site`
command creates the editable `experience` folder once. The existing viewer and its upgrade
receipt stay separate. Use the same CLI for room and model changes.

```sh
tool=.agents/skills/instafy-spatial/spatial.mjs
node "$tool" site sites/studio
# Customize the three files in sites/studio/experience, then look at both screenshots
node "$tool" check sites/studio
node "$tool" check sites/studio --chat
node "$tool" serve sites/studio --site --port 5146
```

The [authoring guide](.agents/skills/instafy-spatial/references/authoring.md) includes
camera and lighting examples. The checker uses an installed Instafy CLI with Chromium on
a temporary loopback port. Add `--chat` to inspect a 360 × 415 embedded view. New tours
keep controls below the scene on short phones and let you tap a stop again to reset its
camera. An exit code alone does not tell you how the scene looks.
For local development without that CLI, open the site on the specified loopback port.

To check an editor without creating a custom site, run
`node "$tool" check sites/studio --editor --chat`. It serves a temporary read-only
copy of the view and waits for the scan and models to render. Check the returned
image even when the command succeeds. A timeout or missing image means the view
is unconfirmed. Older editors may need a reviewed viewer update first.

## Browser tests

With `@playwright/test` available to Node and the WebKit and Chromium browsers installed,
run `node --test tests/*.browser.mjs` to check placement immediately after an upload and
the model and floor controls in a short preview. On a phone, also open the keyboard while
editing a number, check that the value stays visible and scroll the dialog to confirm or cancel.
