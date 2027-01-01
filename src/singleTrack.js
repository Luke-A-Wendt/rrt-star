// Legacy saved profiles in metres. Named presets specify their own fixed
// dimensions. Drawing and collision checks share the same three rectangles.
const profiles = {
  motorcycle: {base:.70, radius:.14, tire:.082, width:.18},
  bicycle:    {base:1.08, radius:.30, tire:.068, width:.12},
  scooter:    {base:.46, radius:.06, tire:.040, width:.10},
};
const factors = {compact:.85, standard:1, spread:1.2};

export function compileCycle(spec) {
  const {profile, dimensions, placement = 'standard'} = spec.bodies[0];
  const scale = spec.scale ?? 1;
  const dims = dimensions ?? profiles[profile];
  const radius = dims.radius * scale, tire = dims.tire * scale, width = dims.width * scale;
  const wheelbase = dims.base * factors[placement] * scale;
  const length = wheelbase + 2 * radius;
  // End the body just inside each wheel to keep the parts connected
  // throughout the steering sweep.
  const body = {hx:wheelbase/2 - .4*tire, hy:width/2};
  const wheel = {hx:radius, hy:tire/2};
  // The fixed axle tracks the reference point. If both wheels steer,
  // that reference lies midway between the two contacts.
  const rearX = spec.steering === 'front' ? 0 : spec.steering === 'rear' ? -wheelbase : -wheelbase/2;
  const frontX = rearX + wheelbase;
  const lever = Math.max(-rearX, frontX);
  const rearDrive = spec.bodies[0].drive !== 'front';
  const frontDrive = spec.bodies[0].drive !== 'rear';
  // The change in atan(x*k) per unit of curvature never exceeds |x|.
  const swivel = Math.hypot(wheel.hx, wheel.hy);
  return {...spec, profile, body, wheel, wheelbase, rearX, frontX, frontDrive, rearDrive, length, width, span:length,
    reach:lever + swivel, bendReach:lever * swivel, balance:true,
    articulated:false, pivot:false, boxCount:3, nose:2};
}

function place(box, part, x, y, c, s) {
  box.x = x;
  box.y = y;
  box.c = c;
  box.s = s;
  box.hx = part.hx;
  box.hy = part.hy;
}

// At longitudinal station d, the wheel velocity per signed metre
// is (1, d*k) in the body frame. Its angle follows that tangent.
export function cycleBoxes(model, boxes, x, y, h, k) {
  const {body, rearX, frontX, wheel} = model;
  const c = Math.cos(h), s = Math.sin(h);
  const mid = (rearX + frontX) / 2;
  place(boxes[0], body, x + c*mid, y + s*mid, c, s);
  for (let i = 1; i <= 2; i++) {
    const d = i === 1 ? rearX : frontX;
    const steer = h + Math.atan(d*k);
    place(boxes[i], wheel, x + d*c, y + d*s, Math.cos(steer), Math.sin(steer));
  }
  return boxes;
}

export function cycleParts(model, boxes, k) {
  const wheels = boxes.splice(-2);
  for (const [i,wheel] of wheels.entries()) {
    const d = i === 0 ? model.rearX : model.frontX;
    Object.assign(wheel, {speed:Math.hypot(1, d*k), slip:0, caster:false,
      drive:i === 0 ? model.rearDrive : model.frontDrive, mode:d === 0 ? 'fixed' : 'steer', axle:1-i, body:0});
  }
  return {panels:boxes, links:[], wheels};
}
