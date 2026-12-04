export interface Card {
  pc: number;
  ease: number;
  intervalDays: number;
  due: number; // epoch ms
  reps: number;
  /** exponential moving averages */
  avgScore: number;
  avgMs: number;
  lastSeen: number;
}

const DAY = 86_400_000;

export function newCard(pc: number): Card {
  return { pc, ease: 2.2, intervalDays: 0, due: 0, reps: 0, avgScore: 0, avgMs: 0, lastSeen: 0 };
}

/** Modified SM-2: poor or failed answers shorten the interval. */
export function reviewCard(c: Card, score: number, pass: boolean, reactionMs: number, now = Date.now()): Card {
  const a = c.reps === 0 ? 1 : 0.3;
  const next: Card = {
    ...c,
    reps: c.reps + 1,
    avgScore: c.avgScore + (score - c.avgScore) * a,
    avgMs: c.avgMs + (reactionMs - c.avgMs) * a,
    lastSeen: now,
  };
  if (!pass) {
    next.ease = Math.max(1.3, c.ease - 0.2);
    next.intervalDays = 0;
  } else if (score >= 80) {
    next.ease = Math.min(3, c.ease + 0.1);
    next.intervalDays = Math.max(1, (c.intervalDays || 1) * next.ease);
  } else {
    next.intervalDays = Math.max(1, (c.intervalDays || 1) * 1.2);
  }
  next.due = now + next.intervalDays * DAY;
  return next;
}

/** 0..1 mastery, or null if never practised. */
export function mastery(c: Card | undefined): number | null {
  if (!c || c.reps === 0) return null;
  const rep = Math.min(1, c.reps / 5); // need a few repetitions to count as mastered
  return Math.max(0, Math.min(1, (c.avgScore / 100) * (0.5 + 0.5 * rep)));
}

export function weight(c: Card | undefined, now = Date.now()): number {
  const m = mastery(c);
  if (m === null) return 3;
  return 1 + 3 * (1 - m) + (c && c.due <= now ? 2 : 0) + (c && c.due > now ? -0.8 : 0);
}

/** Weighted random pick from pool by SRS priority (min weight 0.2). */
export function pickWeighted(pool: number[], cards: Record<number, Card>, rnd = Math.random, now = Date.now()): number {
  const ws = pool.map((pc) => Math.max(0.2, weight(cards[pc], now)));
  let r = rnd() * ws.reduce((a, b) => a + b, 0);
  for (let i = 0; i < pool.length; i++) {
    r -= ws[i];
    if (r <= 0) return pool[i];
  }
  return pool[pool.length - 1];
}

/** red → amber → green; gray when unknown. */
export function masteryColor(m: number | null): string {
  if (m === null) return '#3a3f4f';
  return `hsl(${Math.round(m * 120)}, 70%, 45%)`;
}
