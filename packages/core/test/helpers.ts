import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { computeStandings, fromMelee } from '../src/index.ts';
import type { Match, ProxyRound, ProxyTournament, Tournament } from '../src/index.ts';

const DEFAULT_ID = '484511';

function rawDir(id: string): string {
  return fileURLToPath(new URL(`../../../fixtures/melee/${id}/raw/`, import.meta.url));
}

export function readJson(name: string, id: string = DEFAULT_ID): any {
  return JSON.parse(readFileSync(rawDir(id) + name, 'utf8'));
}

/** Fixtures with standings and matches for every round (Baltimore, 498211, is page-only). */
export const FULL_FIXTURES = ['484511', '493469', '464438', '484355', '465966', '505142', '504384', '504989'] as const;

export function proxyRounds(id: string = DEFAULT_ID): ProxyRound[] {
  const html = readFileSync(rawDir(id) + 'tournament.html', 'utf8');
  const out: ProxyRound[] = [];
  const seen = new Set<number>();
  for (const m of html.matchAll(/<button[^>]*round-selector[^>]*data-id="(\d+)" data-name="([^"]+)"[^>]*>/g)) {
    const id = Number(m[1]);
    if (seen.has(id)) continue;
    seen.add(id);
    out.push({ id, name: m[2]!, started: true, completed: true, kind: /^round\s*\d+$/i.test(m[2]!) ? 'swiss' : 'playoff' });
  }
  return out;
}

/** Swiss round ids in order, read from the tournament page. */
export function swissRoundIds(id: string = DEFAULT_ID): number[] {
  return proxyRounds(id).filter((r) => r.kind === 'swiss').map((r) => r.id);
}

export const SWISS_ROUND_IDS = swissRoundIds(DEFAULT_ID);

export function fixtureInput(id: string = DEFAULT_ID): { tournament: ProxyTournament; standings: Record<number, unknown>; matches: Record<number, unknown> } {
  const rounds = proxyRounds(id);
  const standings: Record<number, unknown> = {};
  const matches: Record<number, unknown> = {};
  for (const r of rounds) {
    standings[r.id] = readJson(`standings-${r.id}.json`, id);
    matches[r.id] = readJson(`matches-${r.id}.json`, id);
  }
  return {
    tournament: {
      id: Number(id),
      name: `Fixture ${id}`,
      startDate: '2026-11-14T18:00:00.0000000Z',
      statusText: 'Ended',
      rounds,
      standingsConfig: readJson('standings-config.json', id),
      fetchedAt: '2026-11-16T00:00:00Z',
      source: 'site',
    },
    standings,
    matches,
  };
}

export function fixtureTournament(id: string = DEFAULT_ID): Tournament {
  return fromMelee(fixtureInput(id));
}

/**
 * Events transcribed from Melee's tournament page instead of captured raw
 * (fixtures/events/<id>.json, see fixtures/README.md): every Swiss result, plus
 * Melee's standings after the last two rounds.
 */
export const EVENT_FIXTURES = ['479037', '476076'] as const;

/** Every event with a complete Swiss history, in either format. */
export const ALL_FIXTURES: readonly string[] = [...FULL_FIXTURES, ...EVENT_FIXTURES];

export interface EventFixture {
  id: string;
  name: string;
  startDate: string;
  players: number;
  topCut: number;
  /** One list per Swiss round of [table, a, b, games "a-b-drawn" or "bye"]. */
  rounds: Array<Array<[number | null, number, number | null, string]>>;
  /** Melee's own standings by round number: [player, points, OMW%, TGW%, OGW%]. */
  standings: Record<string, Array<[number, number, number, number, number]>>;
}

const isEvent = (id: string): boolean => (EVENT_FIXTURES as readonly string[]).includes(id);
const eventPid = (n: number): string => String(5000 + n);

export function eventFixture(id: string): EventFixture {
  return JSON.parse(readFileSync(fileURLToPath(new URL(`../../../fixtures/events/${id}.json`, import.meta.url)), 'utf8'));
}

function eventTournament(id: string): Tournament {
  const e = eventFixture(id);
  const inFinal = new Set(e.rounds.at(-1)!.flatMap((m) => [m[1], m[2]]));
  return {
    id,
    source: 'melee',
    name: e.name,
    startDate: e.startDate,
    playerCount: e.players,
    swissRounds: e.rounds.length,
    topCut: e.topCut,
    // The page does not say who dropped; nobody without a final-round match was still in.
    players: Array.from({ length: e.players }, (_, i) => ({
      id: eventPid(i + 1),
      name: `Player ${String(i + 1).padStart(3, '0')}`,
      dropped: !inFinal.has(i + 1),
    })),
    rounds: e.rounds.map((ms, i) => ({
      number: i + 1,
      status: 'completed' as const,
      matches: ms.map(([table, a, b, games]): Match => {
        const [aWins, bWins, draws] = games.split('-').map(Number);
        return {
          table,
          a: eventPid(a),
          b: b === null ? null : eventPid(b),
          result: games === 'bye' ? { kind: 'bye' } : { kind: 'games', aWins: aWins!, bWins: bWins!, draws: draws! },
        };
      }),
    })),
    scoring: { win: 3, draw: 1, loss: 0, percentageFloor: 1 / 3 },
    fetchedAt: null,
  };
}

/** Any complete fixture, raw or transcribed. */
export function loadTournament(id: string): Tournament {
  return isEvent(id) ? eventTournament(id) : fixtureTournament(id);
}

/**
 * Melee's standings rows after `round`, in Melee's row shape. Transcribed events
 * have them for the last two Swiss rounds only, without match and game records,
 * so those two columns are computed from the results.
 */
export function standingsRows(id: string, round: number): any[] {
  if (!isEvent(id)) return readJson(`standings-${swissRoundIds(id)[round - 1]}.json`, id).data;
  const mine = new Map(computeStandings(eventTournament(id), round).map((r) => [r.playerId, r]));
  const rec = (r: { wins: number; losses: number; draws: number }) => `${r.wins}-${r.losses}-${r.draws}`;
  return eventFixture(id).standings[round]!.map(([player, points, omw, gw, ogw], i) => {
    const me = mine.get(eventPid(player))!;
    return {
      Rank: i + 1,
      Team: { ID: Number(me.playerId), Players: [{ DisplayName: me.name }] },
      Points: points,
      MatchRecord: rec(me.record),
      GameRecord: rec(me.games),
      OpponentMatchWinPercentage: omw / 100,
      TeamGameWinPercentage: gw / 100,
      OpponentGameWinPercentage: ogw / 100,
    };
  });
}

/** Fixture truncated to `through` Swiss rounds (later rounds dropped entirely). */
export function truncated(t: Tournament, through: number, opts: { postedNext?: boolean } = {}): Tournament {
  const rounds = t.rounds
    .filter((r) => r.number <= through + (opts.postedNext ? 1 : 0))
    .map((r) =>
      r.number <= through
        ? r
        : { ...r, status: 'in-progress' as const, matches: r.matches.map((m) => ({ ...m, result: null })) },
    );
  return { ...t, rounds };
}
