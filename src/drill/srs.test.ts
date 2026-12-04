import { describe, expect, it } from 'vitest';
import { mastery, newCard, pickWeighted, reviewCard, type Card } from './srs';

describe('srs', () => {
  it('failure resets interval and lowers ease', () => {
    const c = reviewCard(newCard(0), 20, false, 3000);
    expect(c.intervalDays).toBe(0);
    expect(c.ease).toBeLessThan(2.2);
  });
  it('good answers grow the interval', () => {
    let c = newCard(0);
    c = reviewCard(c, 95, true, 800);
    const first = c.intervalDays;
    c = reviewCard(c, 95, true, 800);
    expect(c.intervalDays).toBeGreaterThan(first);
  });
  it('mastery is null until practised and rises with good reps', () => {
    expect(mastery(newCard(1))).toBeNull();
    let c = newCard(1);
    for (let i = 0; i < 5; i++) c = reviewCard(c, 95, true, 700);
    expect(mastery(c)!).toBeGreaterThan(0.85);
  });
  it('favours weak notes', () => {
    const cards: Record<number, Card> = {};
    let good = newCard(0);
    for (let i = 0; i < 6; i++) good = reviewCard(good, 98, true, 600);
    cards[0] = good;
    cards[1] = reviewCard(newCard(1), 10, false, 5000);
    let weak = 0;
    for (let i = 0; i < 1000; i++) if (pickWeighted([0, 1], cards) === 1) weak++;
    expect(weak).toBeGreaterThan(700);
  });
});
