import { describe, expect, it } from 'vitest';
import { stepVuSpring, type VuSpringState } from './vuSpring';

describe('stepVuSpring', () => {
  it('converges smoothly to target from rest within 0.8s', () => {
    let s: VuSpringState = { angle: -38, velocity: 0 };
    for (let i = 0; i < 48; i++) {
      s = stepVuSpring(s, 0, 1 / 60);
    }
    expect(Math.abs(s.angle)).toBeLessThan(0.25);
    expect(Math.abs(s.velocity)).toBeLessThan(1.0);
  });

  it('produces a subtle analog spring overshoot (3%..15%) on a step input', () => {
    let s: VuSpringState = { angle: -30, velocity: 0 };
    let peak = -30;
    for (let i = 0; i < 60; i++) {
      s = stepVuSpring(s, 0, 1 / 60);
      if (s.angle > peak) peak = s.angle;
    }
    // Step size is 30 deg toward 0; peak should overshoot slightly past 0 (+0.9 .. +4.5 deg)
    expect(peak).toBeGreaterThan(0.9);
    expect(peak).toBeLessThan(4.5);
    expect(s.angle).toBeCloseTo(0, 1);
  });

  it('strongly rejects rapid +/-10 deg frame-to-frame jitter', () => {
    let s: VuSpringState = { angle: 0, velocity: 0 };
    let maxAbs = 0;
    for (let i = 0; i < 60; i++) {
      // Alternating +10 / -10 every ~21ms frame (~47 Hz jitter)
      const target = i % 2 === 0 ? 10 : -10;
      s = stepVuSpring(s, target, 0.021);
      if (Math.abs(s.angle) > maxAbs) maxAbs = Math.abs(s.angle);
    }
    expect(maxAbs).toBeLessThan(2.5);
  });
});
