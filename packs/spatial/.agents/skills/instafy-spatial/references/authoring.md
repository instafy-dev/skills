# Authoring a spatial website

The page is an ordinary ES module with local imports. Edit the copy under `sites/<name>/experience/`.
Keep the import map, same-origin paths and the ready signal. Use textContent for labels from files
and avoid external scripts. The starter handles the shared scene, camera controls, resizing and
redraws. It leaves page design, navigation and Three.js content up to you.

## Choose viewpoints

An empty `views` array uses the estimated first view or frames the selected model. For a
tour, start from `room.opening` when available. It gives the eye and target after rotation
by the listed up axis. Convert each `[x, y, z]` to world coordinates with
`[x * scale, (y - floor) * scale, z * scale]` using the saved room settings. Check the result
and refine it. For example, a small scene centered at the origin might use

```js
const views = [
  { label: 'Overview', eye: [2, 1.7, 3], target: [0, 1, 0], fov: 60 },
  { label: 'Detail', eye: [0.8, 1.2, 1], target: [0, 0.6, 0], fov: 48, portraitFov: 67 }
];
```

The first entry opens by default. Keep the eye near the capture path and aim at a specific
subject. Check the actual images with `check sites/<name> --view 1` and again with `--chat`.
Try another up axis if the scan appears inverted. Use `focusBounds` when available to
exclude remote points. An estimate can still point into a wall.

The starter widens the field of view on narrow screens. Set `portraitFov` to override.
On short phones it hides the title and puts the buttons below the canvas. Keep any caption
to one line beside the controls. Avoid covering the subject. Guided stops limit orbit and zoom.
Tap the same stop to reset. Adjust those limits in `visit` for the particular capture.

## Guide a tour together

With two or more stops, a new tour offers **Present** in Studio. Pick a stop to
bring followers there. Studio shares its number, so each screen uses the local
camera pose and fits it to the available space. Orbit and zoom stay local.
Keep stops in the same order for everyone. Selecting a different stop while
following tells Studio you want to explore on your own.

Keep `visit` limited to showing a view. A remote stop must never open a URL,
submit a form or change the layout. Leave participant names, photos and access
checks to Studio. Existing pages keep their own code after a plugin update.

## Compose a scene

Use ordinary imports such as `import * as THREE from 'three'`. Inside `start`, `stage.scene`
is the live Three.js scene. The shared stage already creates Spark when the layout has a scan.
Add labels, paths, geometry, interactions or your own controls, then call `draw()` after changes.
For example, tune `light.position.set(-2, 4, 1)` and `light.intensity = 1.6` for a warm side light.
Lights affect models. A scan already includes its lighting.

For per-object effects, use the saved model ID. `stage.modelGroup(id)` returns the current
Three.js group, initially empty while the GLB loads. Look it up again after replacement.
A filename changes with the edited asset. Keep the finish attached to the intended parts
of the instance and recheck a replacement visually.

The new starter sets `contactShadows: true` in the options passed to `createStage`. This adds
a soft, unselectable footprint at Y = 0 for each supported GLB. The footprint moves,
turns and scales with the model. Call `stage.shadows(false)` and `stage.shadows(true)`
to compare a view with and without the effect. The editor has the same control in
**View controls**. These changes apply only to the current view.

For an existing authored site, update the managed viewer first and opt in explicitly.
Omitting the option in presentation mode leaves the page unchanged. Set it to
`false` when you supply shadows yourself or the scene has no flat floor. The stage
uses the model's lowest opaque edges and faces and skips models with more than
60,000 opaque triangles. A point contact or a very thin base may leave little shade.
The scan supplies no solid floor or depth mask. A shadow can cross a scanned object
in the foreground. Check every stop and turn off the effect if it looks misplaced.

Place or revise Blender models with the layout CLI so movement, selection and source matching
survive chat edits. Keep extra decorations in your code separate from those saved instances.
For an empty starter, supply your own Three.js content before the first render. If custom content
loads asynchronously, hold the ready marker until that content and the shared stage have drawn.
