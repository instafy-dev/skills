# Spatial

Put Blender models into an existing room scan. You can try layouts before moving furniture, change a
single model in chat and return to the same scene. Spatial runs as an Instafy skill and a private
website. Rendering happens on the viewing device with [Spark](https://sparkjs.dev/) and
[Three.js](https://threejs.org/).

## Try it in a personal space

```text
/skills import https://github.com/instafy-dev/skills/tree/main/packs/spatial/.agents/skills/instafy-spatial
```

Ask “Open an editable room layout for me. I have a scan and a Blender model.”

1. Open the private preview. Use **Add a file** or **+** and choose a room scan. Add a GLB the same way. You can also ask for a Blender model already in the space by name.
2. Orbit with one finger and pinch to zoom. Choose **Align floor** to set the up axis, floor height and scale. The floor grid helps line up the scan.
3. Pick the object, choose **Place** and tap the floor. Turn it in 15° steps or use exact values. Try “Rotate this another 30 degrees” in chat. For a model created in this space, try “Round the corners and make the legs dark green. Leave it where it is.” Keep the original GLB at the top level of the space with its editable Blender files. Spatial checks which copy you selected and keeps its placement when replacing the model.

Use scans you have permission to bring into the space. The preview defaults to view-only. Direct editing lets anyone who can open the preview change the layout and upload files. Keep this mode for personal spaces. Files and prior copies remain in the workspace after removing a model from the layout. On current hosted machines Instafy batches changes for the next workspace save. Allow a few seconds after editing before stopping the machine. On other installations changes stay in local files.

## What fits

| Input | Supported |
| --- | --- |
| Room | One Gaussian SPZ v2–4 without extensions or LOD, or binary little-endian Gaussian PLY including packed SuperSplat. Up to 20 MiB and 1 million splats. |
| Model | Up to 12 static, self-contained Blender GLBs with simple materials. Up to 12 MiB each. Export without textures, animation or compression. |
| Layout | Up to 256 MiB and 256 saved source copies including prior versions. A browser with WebGL 2 is required for 3D. Use smaller scans on phones. |

A regular point cloud, video or photo needs reconstruction before import. Room scale and floor position require a known reference for accurate placement. The scene is a visual approximation. It does not detect obstacles, measure clearances or launch live AR.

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

With `@playwright/test` available to Node and the WebKit and Chromium browsers installed,
run `node --test tests/*.browser.mjs` to check placement immediately after an upload and
the model and floor controls in a short preview. On a phone, also open the keyboard while
editing a number, check that the value stays visible and scroll the dialog to confirm or cancel.
