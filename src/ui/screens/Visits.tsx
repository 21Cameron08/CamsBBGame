// Official visit weekends: the planner (pick the game, the host and two stops), the list of
// weekends you've scheduled, and the report card that comes back.
import { useEffect, useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import { useGame, useGameState } from '../../store/gameStore';
import { PlayerFace, Stars, TeamLogo } from '../components/common';
import type { GameState, Recruit, Team, VisitActivity, VisitReport } from '../../engine/types';
import {
  VISIT_ACTS, VISIT_ACT_KEYS, VISIT_HOURS, VISITORS_PER_GAME, activityFit, cancelVisit, hostFit, hostLabel, planVisit, plannedVisits, qualityLabel,
  visitFor, visitForecast, visitGames, visitReportFor,
} from '../../engine/visits';
import { PRIORITY_LABELS, schoolEntry, topPriorities } from '../../engine/recruiting';
import { teamPlayers } from '../../engine/team';
import { spread } from '../../engine/rankings';
import { normCdf } from '../../engine/sim';
import { rivalryOf } from '../../engine/rivalry';
import { chemLabel } from '../../engine/chemistry';
import { sfx } from '../sound';

const gradeTone = (g: string) => (g.startsWith('A') ? 'good' : g.startsWith('B') ? '' : g === 'C' ? 'gold' : 'bad');
const dayLabel = (g: GameState, day: number) => g.calendar[day]?.label.split(' · ')[0] ?? '';

/** the button on a recruit's card: plan a visit, see the one you've set, or the grade it got */
export function VisitButton({ g, r }: { g: GameState; r: Recruit }) {
  const { open, mutate, toast } = useGame.getState();
  const mine = schoolEntry(r, g.user.teamId);
  const planned = visitFor(g, r.id);
  const rep = visitReportFor(g, r.id);
  if (planned) {
    const game = g.schedule.find((x) => x.id === planned.gameId);
    return (
      <button className="btn sm" title="Click to cancel this visit" onClick={() => { if (confirm(`Cancel ${r.first} ${r.last}'s visit?`)) { let res = { ok: false, msg: '' }; mutate((gg) => { res = cancelVisit(gg, r.id); }); toast(res.msg, res.ok ? 'good' : 'bad'); } }}>
        🗓️ Visiting {game ? `${dayLabel(g, game.day)} vs ${g.teams[game.away]?.abbr}` : 'soon'}
      </button>
    );
  }
  if (rep) return <span className={`pill ${gradeTone(rep.grade)}`} title={rep.lines.map((l) => l.text).join(' · ')}>Visit: {rep.grade}</span>;
  if (mine?.visited) return <span className="pill good">Visited</span>;
  return (
    <button className="btn sm" disabled={!!r.committed || g.user.hours < VISIT_HOURS} title="Plan his official visit: the game, the host and what he does. Once per recruit." onClick={() => open({ kind: 'visit', id: r.id })}>
      Official Visit <span className="dim">{VISIT_HOURS}h</span>
    </button>
  );
}

/** the planner (a modal) */
export function VisitPlanner({ id }: { id: string }) {
  const g = useGameState();
  const { mutate, toast, close } = useGame.getState();
  const r = g.recruits[id] as Recruit | undefined;
  const team = g.teams[g.user.teamId];
  const games = useMemo(() => visitGames(g), [g, g.day]); // eslint-disable-line react-hooks/exhaustive-deps
  const firstOpen = games.find((x) => x.booked < VISITORS_PER_GAME);
  const [gameId, setGameId] = useState<string | null>(firstOpen?.game.id ?? null);
  const [hostId, setHostId] = useState('');
  const [acts, setActs] = useState<VisitActivity[]>([]);
  const hosts = useMemo(() => (r ? teamPlayers(g, team.id).map((p) => ({ p, f: hostFit(g, p, r) })).sort((a, b) => b.f.pts - a.f.pts) : []), [g, r, team.id]);
  useEffect(() => { if (!hostId && hosts[0]) setHostId(hosts[0].p.id); }, [hosts, hostId]);
  if (!r) return <div className="empty">This prospect has moved on.</div>;
  const busyHosts = new Set(plannedVisits(g).filter((v) => gameId && v.gameId === gameId).map((v) => v.hostId));
  const top = topPriorities(r.priorities);
  const toggle = (a: VisitActivity) => setActs((x) => (x.includes(a) ? x.filter((y) => y !== a) : x.length >= 2 ? [x[1], a] : [...x, a]));
  const fc = hostId && acts.length === 2 ? visitForecast(g, r, hostId, acts) : null;
  const ready = !!hostId && acts.length === 2 && g.user.hours >= VISIT_HOURS && !busyHosts.has(hostId);
  const go = () => {
    let res = { ok: false, msg: '' };
    mutate((gg) => { res = planVisit(gg, r.id, gameId, hostId, acts); });
    toast(res.msg, res.ok ? 'good' : 'bad');
    if (res.ok) { sfx.click(); close(); }
  };
  return (
    <div style={{ padding: '22px 24px 24px' }}>
      <div className="row" style={{ gap: 14, marginBottom: 6 }}>
        <PlayerFace p={r} size={64} />
        <div style={{ flex: 1, minWidth: 0 }}>
          <div className="eyebrow">Official visit weekend</div>
          <div className="h2">{r.first} {r.last} <Stars n={r.stars} /></div>
          <div className="row wrap gap-s" style={{ marginTop: 6 }}>
            <span className="tiny muted">He cares most about:</span>
            {top.map((k) => <span key={k} className="pill accent">{PRIORITY_LABELS[k]}</span>)}
          </div>
        </div>
      </div>
      <div className="small muted" style={{ marginBottom: 14 }}>He visits once. Pick the game he'll watch, who hosts him and two things to do. A win, the right host and stops that match what he cares about make it a great weekend; a loss or a bad host can set you back.</div>

      <div className="eyebrow" style={{ marginBottom: 6 }}>1 · The weekend</div>
      <div className="grid g2" style={{ gap: 8, marginBottom: 16 }}>
        {games.map(({ game, booked }) => {
          const opp = g.teams[game.away];
          const wp = normCdf(spread(g, game.home, game.away, false) / 11);
          const full = booked >= VISITORS_PER_GAME;
          const rv = rivalryOf(g, game.home, game.away);
          return (
            <div key={game.id} className="card vis-pick" data-on={gameId === game.id} style={{ opacity: full ? 0.45 : 1, cursor: full ? 'not-allowed' : 'pointer' }} onClick={() => !full && setGameId(game.id)}>
              <div className="row nowrap" style={{ gap: 10 }}>
                <TeamLogo team={opp} size={34} />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div className="small b ellipsis">{opp.apRank ? <span className="rank">#{opp.apRank} </span> : null}{opp.school}</div>
                  <div className="tiny muted">{dayLabel(g, game.day)} · {opp.record.w}-{opp.record.l}{rv ? ' · 🔥 rivalry' : ''}</div>
                </div>
                <div style={{ textAlign: 'right' }}>
                  <div className={`small b ${wp >= 0.65 ? 'good' : wp >= 0.45 ? '' : 'bad'}`}>{Math.round(wp * 100)}% to win</div>
                  <div className="tiny muted">{full ? 'Full' : `${booked}/${VISITORS_PER_GAME} visitors`}</div>
                </div>
              </div>
              <div className="tiny muted" style={{ marginTop: 6 }}>{opp.apRank || rv ? 'A big game: a win is worth more, and even a loss shows him the atmosphere.' : wp >= 0.75 ? 'A likely win, without much buzz.' : 'A toss-up. Losing in front of him hurts.'}</div>
            </div>
          );
        })}
        <div className="card vis-pick" data-on={gameId === null} onClick={() => setGameId(null)}>
          <div className="small b">🗓️ A quiet weekend (no game)</div>
          <div className="tiny muted" style={{ marginTop: 6 }}>Happens right away. Nothing can go wrong on the court, but there's no crowd to wow him either.</div>
        </div>
      </div>

      <div className="eyebrow" style={{ marginBottom: 6 }}>2 · His host</div>
      <div className="vis-hosts" style={{ marginBottom: 16 }}>
        {hosts.map(({ p, f }) => {
          const lab = hostLabel(f.pts);
          const busy = busyHosts.has(p.id);
          return (
            <div key={p.id} className="row nowrap vis-host" data-on={hostId === p.id} style={{ opacity: busy ? 0.4 : 1 }} onClick={() => !busy && setHostId(p.id)}>
              <PlayerFace p={p} size={34} team={team} />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div className="small b ellipsis">{p.first} {p.last} <span className="tiny muted">{p.pos} · {p.cls}</span></div>
                <div className="tiny muted ellipsis">{busy ? 'Already hosting someone that weekend' : f.notes.length ? f.notes.join(' · ') : 'no strong pull either way'}</div>
              </div>
              <span className={`tiny b ${lab.tone}`} style={{ whiteSpace: 'nowrap' }}>{lab.label}</span>
            </div>
          );
        })}
      </div>

      <div className="eyebrow" style={{ marginBottom: 6 }}>3 · The itinerary <span className="muted" style={{ textTransform: 'none', letterSpacing: 0 }}>· pick two ({acts.length}/2)</span></div>
      <div className="grid g3" style={{ gap: 8, marginBottom: 16 }}>
        {VISIT_ACT_KEYS.map((a) => {
          const f = activityFit(g, a, r);
          const q = qualityLabel(f.quality);
          return (
            <div key={a} className="card vis-pick" data-on={acts.includes(a)} onClick={() => toggle(a)}>
              <div className="small b">{VISIT_ACTS[a].icon} {VISIT_ACTS[a].label}</div>
              <div className="tiny muted" style={{ margin: '4px 0 6px', minHeight: 28 }}>{VISIT_ACTS[a].desc}</div>
              <div className="row wrap gap-s">
                <span className={`pill ${q.tone}`} style={{ fontSize: 10 }} title="How strong this is at your school">{q.label}</span>
                {f.cares && <span className="pill accent" style={{ fontSize: 10 }}>He cares about this</span>}
              </div>
            </div>
          );
        })}
      </div>

      <div className="row wrap" style={{ gap: 10 }}>
        <div className="small">
          {fc ? <>Your plan: <b className={fc.tone}>{fc.label}</b><span className="muted"> · locker room: {chemLabel(team.chem ?? 60).label.toLowerCase()}</span></> : <span className="muted">Pick a host and two stops to see how the plan looks.</span>}
          {gameId && <div className="tiny muted">The game decides the rest. He won't commit anywhere until the visit happens.</div>}
        </div>
        <div className="spacer" />
        <span className="tiny muted">{g.user.hours}h available</span>
        <button className="btn primary lg" disabled={!ready} onClick={go}>Schedule the visit · {VISIT_HOURS}h</button>
      </div>
    </div>
  );
}

/** on the Recruiting page: the weekends you have coming up, and how recent ones went */
export function VisitWeekends({ g }: { g: GameState }) {
  const open = useGame((s) => s.open);
  const planned = plannedVisits(g);
  const log = (g.user.visitLog ?? []).filter((x) => x.season === g.season).slice(0, 6);
  if (!planned.length && !log.length) return null;
  return (
    <div className="card" style={{ marginBottom: 12 }}>
      <div className="card-head"><div className="h3">🗓️ Visit Weekends</div><span className="tiny muted">{planned.length} scheduled</span></div>
      <div className="col" style={{ gap: 6 }}>
        {planned.map((v) => {
          const r = g.recruits[v.recruitId];
          const game = g.schedule.find((x) => x.id === v.gameId);
          const host = g.players[v.hostId];
          if (!r || !game) return null;
          return (
            <div key={v.recruitId} className="row nowrap booster-row" style={{ cursor: 'pointer' }} onClick={() => open({ kind: 'recruit', id: r.id })}>
              <PlayerFace p={r} size={34} />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div className="small b ellipsis">{r.first} {r.last} <Stars n={r.stars} /></div>
                <div className="tiny muted ellipsis">{dayLabel(g, game.day)} vs {g.teams[game.away]?.school} · host {host?.last ?? '—'} · {v.acts.map((a) => VISIT_ACTS[a].label.toLowerCase()).join(' + ')}</div>
              </div>
              <span className="pill">Upcoming</span>
            </div>
          );
        })}
        {log.map((rep) => (
          <div key={rep.recruitId} className="row nowrap booster-row" style={{ cursor: 'pointer', opacity: 0.85 }} onClick={() => g.recruits[rep.recruitId] && open({ kind: 'recruit', id: rep.recruitId })}>
            <span className={`num ${gradeTone(rep.grade)}`} style={{ width: 34, textAlign: 'center', fontSize: 20 }}>{rep.grade}</span>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div className="small b ellipsis">{rep.name}</div>
              <div className="tiny muted ellipsis">{rep.oppId ? `${rep.won ? 'W' : 'L'} ${rep.score} vs ${g.teams[rep.oppId]?.school}` : 'Quiet weekend'} · host {rep.hostName.split(' ').slice(-1)[0]} · relationship {rep.relBefore} → {rep.relAfter}</div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

/** the report card after a visit (a moment overlay) */
export function VisitMoment({ g, team, report, onDone, onGo }: { g: GameState; team: Team; report: VisitReport; onDone: () => void; onGo: () => void }) {
  useEffect(() => { if (report.grade.startsWith('A')) sfx.fanfare(); else sfx.click(); }, [report.grade]);
  const r = g.recruits[report.recruitId];
  const opp = report.oppId ? g.teams[report.oppId] : undefined;
  const d = report.relAfter - report.relBefore;
  return (
    <motion.div initial={{ scale: 0.92, opacity: 0, y: 20 }} animate={{ scale: 1, opacity: 1, y: 0 }} transition={{ type: 'spring', stiffness: 200, damping: 20 }} className="card glow vis-report">
      <div className="row nowrap" style={{ gap: 14, padding: '18px 20px', background: `linear-gradient(120deg, ${team.colors[0]}66, transparent 75%)`, borderBottom: '1px solid var(--line)' }}>
        {r ? <PlayerFace p={r} size={62} /> : null}
        <div style={{ flex: 1, minWidth: 0 }}>
          <div className="eyebrow">Official visit report</div>
          <div className="row" style={{ gap: 8, alignItems: 'baseline' }}><span className="h2 ellipsis" style={{ minWidth: 0 }}>{report.name}</span><Stars n={report.stars} /></div>
          <div className="tiny muted">{opp ? `${report.won ? 'Win' : 'Loss'} ${report.score} vs ${opp.school}` : 'A quiet weekend on campus'} · hosted by {report.hostName}</div>
        </div>
        <motion.div initial={{ scale: 2.4, opacity: 0, rotate: -18 }} animate={{ scale: 1, opacity: 1, rotate: -8 }} transition={{ delay: 0.35 + report.lines.length * 0.22, type: 'spring', stiffness: 260, damping: 13 }} className={`num vis-grade ${gradeTone(report.grade)}`}>{report.grade}</motion.div>
      </div>
      <div className="col" style={{ gap: 0, padding: '8px 20px 4px' }}>
        {report.lines.map((l, i) => (
          <motion.div key={i} className="row nowrap" initial={{ opacity: 0, x: -14 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: 0.25 + i * 0.22 }} style={{ gap: 10, padding: '8px 0', borderBottom: '1px solid var(--line)' }}>
            <span style={{ fontSize: 20, width: 28, textAlign: 'center' }}>{l.icon}</span>
            <span className="small" style={{ flex: 1 }}>{l.text}</span>
            {Math.abs(l.pts) >= 0.5 && <span className={`tiny num b ${l.pts > 0 ? 'good' : 'bad'}`}>{l.pts > 0 ? '+' : '−'}{Math.abs(Math.round(l.pts))}</span>}
          </motion.div>
        ))}
      </div>
      <div className="row wrap" style={{ padding: '12px 20px 18px', gap: 10 }}>
        <div className="small">Relationship <b>{report.relBefore}</b> → <b className={d >= 0 ? 'good' : 'bad'}>{report.relAfter}</b> <span className="muted">({d >= 0 ? '+' : ''}{d})</span></div>
        <div className="spacer" />
        <button className="btn" onClick={onGo}>🎯 Recruiting</button>
        <button className="btn primary" onClick={onDone}>Continue</button>
      </div>
    </motion.div>
  );
}
