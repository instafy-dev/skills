# Authoring a spatial website

The page is an ordinary ES module with local imports. Edit the copy under `sites/<name>/experience/`.
Keep the import map, same-origin paths and the ready signal. Use textContent for labels from files
and avoid external scripts. The starter handles the shared scene, camera controls, resizing and
redraws. It leaves page design, navigation and Three.js content up to you.

## Choose viewpoints

Replace the empty `views` array in `main.js` with poses for this scan. Here is an example for
a small Y-up scene centered at the origin.

```js
const views = [
  { label: 'Overview', eye: [2, 1.7, 3], target: [0, 1, 0], fov: 60 },
  { label: 'Detail', eye: [0.8, 1.2, 1], target: [0, 0.6, 0], fov: 48, portraitFov: 67 }
];
```

The first entry opens by default. Widen `portraitFov` if a narrow screen crops the subject, or use a different eye and target for portrait screens. Check each with `check sites/<name> --view 1`, then 2, etc.
`eye` and `target` use the aligned coordinates of the scene. Choose an eye near the capture path and aim the target at the subject.
Favor small camera moves inside the captured area. A scan's bounding box may include outliers.
Use focusBounds when available, test both directions if the scan looks inverted and inspect the
actual images. For a guided visit give each stop a distinct purpose and change the caption in
`visit`. To limit how far visitors orbit from a good view, set `orbit.minDistance` and
`orbit.maxDistance` or disable rotation with `orbit.enableRotate = false`. These controls cannot
detect walls.

## Compose a scene

Use ordinary imports such as `import * as THREE from 'three'`. Inside `start`, `stage.scene`
is the live Three.js scene. The shared stage already creates Spark when the layout has a scan.
Add labels, paths, geometry, interactions or your own controls, then call `draw()` after changes.
For example, tune `light.position.set(-2, 4, 1)` and `light.intensity = 1.6` for a warm side light.
Lights affect models. A scan already includes its lighting.

For a soft floor shadow, add this inside `start` after creating the stage. Call `updateShadows(state)`
after `stage.sync(state)` inside the scene watcher. This is a visual approximation on the aligned
floor. It can overlap scanned foreground objects. Inspect the result and omit it where misleading.

```js
const shadows = new THREE.Group();
stage.scene.add(shadows);
const plane = new THREE.PlaneGeometry(1, 1);
const surface = document.createElement('canvas');
surface.width = surface.height = 128;
const ctx = surface.getContext('2d');
const gradient = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
gradient.addColorStop(0, 'rgba(0,0,0,.50)');
gradient.addColorStop(1, 'rgba(0,0,0,0)');
ctx.fillStyle = gradient;
ctx.fillRect(0, 0, 128, 128);
const material = new THREE.MeshBasicMaterial({
  map: new THREE.CanvasTexture(surface), transparent: true, depthWrite: false
});
function updateShadows(state) {
  shadows.clear();
  for (const model of state.models) {
    const { min, max } = model.bounds;
    const shade = new THREE.Mesh(plane, material);
    shade.position.set(model.x, 0.003, model.z);
    shade.rotation.order = 'YXZ';
    shade.rotation.set(-Math.PI / 2, model.yaw * Math.PI / 180, 0);
    shade.scale.set(max[0] - min[0], max[2] - min[2], 1).multiplyScalar(1.7 * model.scale);
    shade.renderOrder = 2;
    shadows.add(shade);
  }
  draw();
}
```

Place or revise Blender models with the layout CLI so movement, selection and source matching
survive chat edits. Keep extra decorations in your code separate from those saved instances.
For an empty starter, supply your own Three.js content before the first render. If custom content
loads asynchronously, hold the ready marker until that content and the shared stage have drawn.
