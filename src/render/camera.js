// Turntable camera looking at the origin, with the machine's Z axis kept upright.
//
//   drag left/right   rotate about the Z axis
//   drag up/down      rotate about the horizontal axis through the origin that is parallel to
//                     the screen (the view tilts; it stops just short of the poles)
//   wheel / pinch     zoom towards the origin
//   double click      back to the starting view

import { FOV_DEG, CAMERA_AZIMUTH_DEG, CAMERA_ELEVATION_DEG, MAX_ELEVATION_DEG } from '../../config.js';
import { perspective, lookAt, multiply } from '../math/mat4.js';

const RAD = Math.PI / 180;

export class OrbitCamera {
  constructor(element, onChange) {
    this.element = element;
    this.onChange = onChange;
    this.sceneRadius = 1;
    this.reset(false);
    this._attach();
  }

  reset(notify = true) {
    this.azimuth = CAMERA_AZIMUTH_DEG * RAD;
    this.elevation = CAMERA_ELEVATION_DEG * RAD;
    this.zoom = 1;                    // distance in units of the default distance
    if (notify) this.onChange();
  }

  setSceneRadius(r) { this.sceneRadius = r; }

  /** Distance at which a sphere of the scene radius fits the view comfortably. */
  get distance() {
    return this.zoom * this.sceneRadius / Math.sin(0.5 * FOV_DEG * RAD);
  }

  eye() {
    const d = this.distance, ce = Math.cos(this.elevation);
    return [d * ce * Math.cos(this.azimuth), d * ce * Math.sin(this.azimuth), d * Math.sin(this.elevation)];
  }

  /** { viewProj, eye } for a viewport of the given aspect ratio. */
  matrices(aspect) {
    const eye = this.eye();
    const d = this.distance, r = 1.5 * this.sceneRadius;
    const near = Math.max(d - r, 0.02 * this.sceneRadius), far = d + r;
    // on tall, narrow viewports keep the horizontal extent in view instead
    let fov = FOV_DEG * RAD;
    if (aspect < 1) fov = 2 * Math.atan(Math.tan(fov / 2) / aspect);
    const view = lookAt(eye, [0, 0, 0], [0, 0, 1]);
    return { viewProj: multiply(perspective(fov, aspect, near, far), view), eye };
  }

  _attach() {
    const el = this.element;
    let dragging = false, lastX = 0, lastY = 0;
    el.addEventListener('pointerdown', e => {
      if (e.button !== 0) return;
      dragging = true; lastX = e.clientX; lastY = e.clientY;
      el.setPointerCapture(e.pointerId);
      el.classList.add('dragging');
    });
    el.addEventListener('pointermove', e => {
      if (!dragging) return;
      const dx = e.clientX - lastX, dy = e.clientY - lastY;
      lastX = e.clientX; lastY = e.clientY;
      const speed = 0.0055;
      this.azimuth -= dx * speed;                       // the surface follows the pointer
      const limit = MAX_ELEVATION_DEG * RAD;
      this.elevation = Math.min(limit, Math.max(-limit, this.elevation + dy * speed));
      this.onChange();
    });
    const end = e => {
      if (!dragging) return;
      dragging = false;
      el.classList.remove('dragging');
      if (el.hasPointerCapture(e.pointerId)) el.releasePointerCapture(e.pointerId);
    };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
    el.addEventListener('wheel', e => {
      e.preventDefault();
      // pixels for a mouse wheel or two-finger scroll; a pinch arrives as ctrl + wheel with small deltas
      let delta = e.deltaY;
      if (e.deltaMode === 1) delta *= 16; else if (e.deltaMode === 2) delta *= 400;
      if (e.ctrlKey) delta *= 6;
      this.zoom = Math.min(6, Math.max(0.12, this.zoom * Math.exp(delta * 0.0012)));
      this.onChange();
    }, { passive: false });
    el.addEventListener('dblclick', () => this.reset());
  }
}
