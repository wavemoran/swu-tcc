import { beforeAll, describe, expect, it } from 'vitest';
import { analyze, analyzePasted, computeStandings } from '../src/index.ts';
import type { Analysis, Match, MatchResult, Outcome, Scenario, Tournament } from '../src/index.ts';
import { EVENT_FIXTURES, eventFixture, loadTournament, truncated } from './helpers.ts';

/**
 * Real final rounds where intentional draws decided the cut.
 *
 *  479037 (Dallas): tables 1-4 all drew and table 5 played, so five players on
 *  13 points shared four seats. The player seeded 7th drew and finished 9th.
 *  476076 (Aloha): the same top of the field, but the player seeded 9th was
 *  paired down and lost, so all eight who drew made it.
 */

const SEEDS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
const ID: MatchResult = { kind: 'games', aWins: 0, bWins: 0, draws: 3 };
const A: MatchResult = { kind: 'games', aWins: 2, bWins: 0, draws: 0 };
const B: MatchResult = { kind: 'games', aWins: 0, bWins: 2, draws: 0 };

/** The event before its last round, pairings posted, with players addressed by rank. */
function lastRound(id: string) {
  const full = loadTournament(id);
  // Everyone dropped in the fixture had left before the last round, so nothing to undo.
  const last = full.rounds.length;
  const before = computeStandings(full, last - 1);
  const posted = truncated(full, last - 1, { postedNext: true });
  const byRank = (rank: number) => before[rank - 1]!.playerId;
  /** Posted round with some tables (by number) already reported. */
  const withResults = (results: Record<number, MatchResult>): Tournament => ({
    ...posted,
    rounds: posted.rounds.map((r) =>
      r.number < last ? r : { ...r, matches: r.matches.map((m) => ({ ...m, result: results[m.table ?? -1] ?? null })) },
    ),
  });
  return { full, posted, before, byRank, withResults, predicted: truncated(full, last - 1), last };
}

const by = (a: Analysis, o: Outcome): Scenario => a.scenarios.find((s) => s.outcomes[0] === o)!;
const draw = (t: Tournament, playerId: string, seed?: number) => by(analyze(t, { playerId, seed }), 'draw');

describe.each(EVENT_FIXTURES)('transcribed event %s', (id) => {
  const e = eventFixture(id);
  const t = loadTournament(id);
  for (const round of Object.keys(e.standings).map(Number)) {
    it(`reproduces Melee's order, points and tiebreakers after round ${round}`, () => {
      const mine = computeStandings(t, round);
      expect(mine).toHaveLength(e.players);
      e.standings[round]!.forEach(([player, points, omw, gw, ogw], i) => {
        const me = mine[i]!;
        expect(me.playerId, `rank ${i + 1}`).toBe(String(5000 + player));
        expect(me.points).toBe(points);
        expect(me.omw * 100).toBeCloseTo(omw, 3);
        expect(me.gw * 100).toBeCloseTo(gw, 3);
        expect(me.ogw * 100).toBeCloseTo(ogw, 3);
      });
    });
  }
});

describe('Dallas (479037): a draw that missed the cut', () => {
  const d = lastRound('479037');

  it('the player seeded 7th drew and finished 9th; the one seeded 4th scraped in and won the event', () => {
    const final = computeStandings(d.full);
    const rank = (pid: string) => final.find((r) => r.playerId === pid)!.rank;
    expect([4, 5, 6, 7, 8].map((r) => rank(d.byRank(r)))).toEqual([8, 5, 6, 9, 7]);
  });

  it('predicts the rematch-shifted pairings that sat the 7th seed at table 3', () => {
    const opp = (rank: number) => analyze(d.predicted, { playerId: d.byRank(rank) }).nextOpponent!.playerId;
    expect([1, 2, 4, 6, 9].map(opp)).toEqual([3, 5, 7, 8, 10].map(d.byRank));
  });

  it.each(['predicted', 'posted'] as const)('does not call the draw ID SAFE for the 7th to 10th seeds (%s pairings)', (mode) => {
    for (const rank of [7, 8, 9, 10]) {
      const a = analyze(d[mode], { playerId: d.byRank(rank) });
      expect(by(a, 'draw').status, `seed ${rank}`).toBe('bubble');
      expect(a.verdict.status, `seed ${rank}`).toBe('win-and-in');
    }
    // 9th and 10th are last on tiebreakers of everyone who can draw in.
    expect(draw(d[mode], d.byRank(10)).probability).toBeLessThan(0.6);
  });

  it('proves the draw for the three players on 13 once pairings are posted', () => {
    for (const rank of [1, 2, 3]) expect(draw(d.posted, d.byRank(rank)).certainty).toBe('certain');
  });

  // Ten full analyses per rank, so each rank is its own test: all fifty in one timed out on CI.
  describe.each([6, 7, 8, 9, 10])('draw odds for the player seeded %i', (rank) => {
    let p: number[] = [];
    beforeAll(() => {
      p = SEEDS.map((seed) => draw(d.posted, d.byRank(rank), seed).probability);
    });

    it('are the same whatever the random seed (lower tables move tiebreakers, so they must be sampled many times)', () => {
      expect(p).toHaveLength(SEEDS.length);
      expect(Math.max(...p) - Math.min(...p), p.join(' ')).toBeLessThan(0.07);
    });
  });

  it('if table 4 plays to a result, table 3 can draw in, but it is proven only once the player on 10 points has lost', () => {
    // Table 6 is 10 v 9 points: a win for the player on 10 would also reach 13.
    const t6 = d.posted.rounds[d.last - 1]!.matches.find((m) => m.table === 6)!;
    const tenLoses = t6.a === d.byRank(11) ? B : A;
    for (const four of [A, B]) {
      const open = d.withResults({ 1: ID, 2: ID, 4: four, 5: A });
      const closed = d.withResults({ 1: ID, 2: ID, 4: four, 5: A, 6: tenLoses });
      for (const rank of [4, 7]) {
        expect(draw(open, d.byRank(rank)).certainty).toBe('estimated');
        expect(draw(open, d.byRank(rank)).probability).toBeGreaterThanOrEqual(0.9);
        expect(draw(closed, d.byRank(rank)).certainty).toBe('certain');
      }
    }
  });

  it('once tables 1, 2 and 4 have drawn and table 5 has played, the 7th seed draw is a real gamble', () => {
    const s = draw(d.withResults({ 1: ID, 2: ID, 4: ID, 5: A }), d.byRank(7));
    console.log('Dallas, 7th seed, draw after tables 1, 2, 4 drew and 5 played:', s.probability);
    expect(s.certainty).toBe('estimated');
    expect(s.probability).toBeGreaterThan(0.2);
    expect(s.probability).toBeLessThan(0.8);
  });
});

describe('if the other tables inside the cut all draw', () => {
  const dallas = lastRound('479037');
  const aloha = lastRound('476076');
  const all = (t: Tournament, pid: string) => analyze(t, { playerId: pid }).ifTopTablesDraw;

  /** Independent check: fix those draws, play the rest at random, rank from scratch. */
  function brute(d: ReturnType<typeof lastRound>, focus: string, tables: number[]): number {
    const round = d.posted.rounds[d.last - 1]!;
    let state = 777;
    const rnd = () => {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      return state / 4294967296;
    };
    const N = 2000;
    let hits = 0;
    for (let i = 0; i < N; i++) {
      const matches = round.matches.map((m) => {
        const short = rnd() < 0.5 ? 0 : 1;
        const result: MatchResult = tables.includes(m.table!)
          ? ID
          : rnd() < 0.5
            ? { kind: 'games', aWins: 2, bWins: short, draws: 0 }
            : { kind: 'games', aWins: short, bWins: 2, draws: 0 };
        return { ...m, result };
      });
      const t = { ...d.posted, rounds: [...d.posted.rounds.slice(0, -1), { ...round, matches }] };
      if (computeStandings(t).find((r) => r.playerId === focus)!.rank <= 8) hits++;
    }
    return hits / N;
  }

  it('shows the trap in Dallas: table 5 plays, so someone on 13 misses', () => {
    const seventh = all(dallas.posted, dallas.byRank(7))!;
    console.log('Dallas, 7th seed, if the other top 8 tables draw:', seventh);
    expect(seventh.tables).toBe(3); // 1, 2 and 4; the 9th and 10th seeds at table 5 play
    expect(seventh.certainty).toBe('estimated');
    expect(seventh.probability).toBeLessThan(draw(dallas.posted, dallas.byRank(7)).probability - 0.1);
    expect(Math.abs(seventh.probability - brute(dallas, dallas.byRank(7), [1, 2, 3, 4]))).toBeLessThan(0.05);
    // The 10th seed is last on tiebreakers: with the top four tables drawing, so is their draw.
    expect(all(dallas.posted, dallas.byRank(10))!.tables).toBe(4);
    expect(all(dallas.posted, dallas.byRank(10))!.probability).toBeLessThan(0.3);
  });

  it('matches an independent ranking in Aloha too', () => {
    const eighth = all(aloha.posted, aloha.byRank(8))!;
    expect(eighth.tables).toBe(3);
    expect(Math.abs(eighth.probability - brute(aloha, aloha.byRank(8), [1, 2, 3, 4]))).toBeLessThan(0.05);
  });

  it('skips tables that have already finished', () => {
    const t = dallas.withResults({ 1: ID, 2: ID, 5: A });
    expect(all(t, dallas.byRank(7))!.tables).toBe(1);
    expect(all(dallas.withResults({ 1: ID, 2: ID, 4: ID, 5: A }), dallas.byRank(7))).toBeNull();
  });

  it('is absent when the draw is proven either way, or more than one round remains', () => {
    expect(all(dallas.posted, dallas.byRank(1))).toBeNull();
    expect(all(aloha.posted, aloha.byRank(10))).toBeNull();
    expect(analyze(truncated(dallas.full, 4), { playerId: dallas.byRank(7), simulations: 900 }).ifTopTablesDraw).toBeNull();
  });

  it('explains itself in the assumptions', () => {
    expect(analyze(dallas.posted, { playerId: dallas.byRank(7) }).assumptions.join(' ')).toMatch(/3 other unfinished tables/);
  });

  it('works from pasted standings too', () => {
    const rows = dallas.before.map((r) => ({ rank: r.rank, name: r.name, points: r.points, record: r.record, games: r.games, omw: r.omw, gw: r.gw, ogw: r.ogw, dropped: r.dropped }));
    const names = new Map(dallas.before.map((r) => [r.playerId, r.name]));
    const nextRound = dallas.posted.rounds[dallas.last - 1]!.matches.map((m) => ({ a: names.get(m.a)!, b: m.b && names.get(m.b)! }));
    const a = analyzePasted({ topCut: 8, swissRounds: 6, roundsPlayed: 5, rows, nextRound }, { playerName: rows[6]!.name });
    expect(a.ifTopTablesDraw!.tables).toBe(3);
    expect(a.ifTopTablesDraw!.probability).toBeLessThan(by(a, 'draw').probability);
  });

  it('labels a loss that still makes it LOSE & IN, not WIN & IN', () => {
    for (const rank of [1, 2, 3]) expect(by(analyze(dallas.posted, { playerId: dallas.byRank(rank) }), 'loss').status).toBe('lose-and-in');
  });
});

describe('Aloha (476076): the same draws, and everyone made it', () => {
  const d = lastRound('476076');

  it('calls the draw safe for all eight who took it, without claiming proof for the tiebreaker-dependent ones', () => {
    for (let rank = 1; rank <= 8; rank++) {
      const s = draw(d.posted, d.byRank(rank));
      expect(s.probability, `seed ${rank}`).toBeGreaterThanOrEqual(0.9);
      expect(s.certainty, `seed ${rank}`).toBe(rank <= 3 ? 'certain' : 'estimated');
    }
  });

  it('a loss at table 5 by the last 4-1 player proves the 8th seed draw; a win makes it a gamble', () => {
    const t5 = d.posted.rounds[d.last - 1]!.matches.find((m) => m.table === 5)!;
    const ninthIsA = t5.a === d.byRank(9);
    const drew = { 1: ID, 2: ID, 3: ID };
    expect(draw(d.withResults({ ...drew, 5: ninthIsA ? B : A }), d.byRank(8)).certainty).toBe('certain');
    const s = draw(d.withResults({ ...drew, 5: ninthIsA ? A : B }), d.byRank(8));
    console.log('Aloha, 8th seed, draw if the 9th seed had won:', s.probability);
    expect(s.certainty).toBe('estimated');
    expect(s.probability).toBeLessThan(0.9);
  });

  it('a draw is useless to the player on 9 points who was paired up', () => {
    expect(draw(d.posted, d.byRank(10)).certainty).toBe('impossible');
  });
});

describe('the engine agrees with full re-ranking on the real bubble', () => {
  it.each([
    ['479037', 6],
    ['479037', 7],
    ['479037', 9],
    ['479037', 10],
    ['476076', 8],
  ] as const)('%s, seed %i, draw', (id, rank) => {
    const d = lastRound(id);
    const focus = d.byRank(rank);
    const pts = new Map(d.before.map((r) => [r.playerId, r.points]));
    const round = d.posted.rounds[d.last - 1]!;
    let state = 12345;
    const rnd = () => {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      return state / 4294967296;
    };
    const play = (m: Match): MatchResult => {
      if (m.a === focus || m.b === focus) return ID;
      // In both events the tables that can draw into the cut are exactly those with both players on 12 or more.
      if (pts.get(m.a)! >= 12 && pts.get(m.b!)! >= 12 && rnd() < 0.5) return ID;
      const short = rnd() < 0.5 ? 0 : 1;
      return rnd() < 0.5 ? { kind: 'games', aWins: 2, bWins: short, draws: 0 } : { kind: 'games', aWins: short, bWins: 2, draws: 0 };
    };
    const N = 3000;
    let hits = 0;
    for (let i = 0; i < N; i++) {
      const matches = round.matches.map((m) => ({ ...m, result: play(m) }));
      const t = { ...d.posted, rounds: [...d.posted.rounds.slice(0, -1), { ...round, matches }] };
      if (computeStandings(t).find((r) => r.playerId === focus)!.rank <= 8) hits++;
    }
    const engine = draw(d.posted, focus).probability;
    expect(Math.abs(engine - hits / N), `engine ${engine} vs brute ${hits / N}`).toBeLessThan(0.05);
  });
});
