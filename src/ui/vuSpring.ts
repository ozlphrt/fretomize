export interface VuSpringState {
  angle: number;
  velocity: number;
}

/**
 * Step an analog damped spring needle toward `target` degrees over `dtSec`.
 * Default stiffness (155) & damping (15.5) give a ~200ms weighted sweep with a
 * subtle ~8% springy overshoot while smoothing out 21ms pitch-frame jitter.
 */
export function stepVuSpring(
  state: VuSpringState,
  target: number,
  dtSec: number,
  stiffness = 155,
  damping = 15.5,
): VuSpringState {
  const dt = Math.min(0.05, Math.max(0.001, dtSec));
  const acc = stiffness * (target - state.angle) - damping * state.velocity;
  const vel = state.velocity + acc * dt;
  const angle = state.angle + vel * dt;
  if (Math.abs(target - angle) < 0.02 && Math.abs(vel) < 0.05) {
    return { angle: target, velocity: 0 };
  }
  return { angle, velocity: vel };
}
