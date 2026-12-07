// Official visit weekends: instead of one button, you plan the trip. Pick the home game he'll
// watch, the player who hosts him and two things to do. How it goes depends on the game, the host,
// whether the itinerary fits what he cares about, and your locker room.
import { clamp, rng } from './rng';
import type { BoxScore, GameState, PlannedVisit, Player, Recruit, RecruitPriorities, ScheduledGame, VisitActivity, VisitLine, VisitReport } from './types';
import { RECRUIT_ACTIONS, addRel, interestOf, schoolEntry, topPriorities } from './recruiting';
import { teamPlayers } from './team';
import { staffEffects } from './staff';
import { chemEdge, chemLabel } from './chemistry';
import { rivalryOf } from './rivalry';
import { humanUsers } from './league';

export const VISIT_HOURS = RECRUIT_ACTIONS.visit.hours;
export const VISITORS_PER_GAME = 3;
/** what just showing him around is worth before anything goes right or wrong */
const BASE = 6;

export const VISIT_ACTS: Record<VisitActivity, { label: string; icon: string; desc: string; pri: (keyof RecruitPriorities)[] }> = {
  facilities: { label: 'Facilities tour', icon: '🏋️', desc: 'Practice gym, weight room, locker room. Sells how you develop pros.', pri: ['pro'] },
  booster: { label: 'Dinner with a booster', icon: '🥩', desc: 'A steakhouse and a conversation about what the collective can do.', pri: ['nil'] },
  academics: { label: 'Academic center', icon: '🎓', desc: 'Advisors, a professor in his major, the degree he’d leave with.', pri: ['academics'] },
  film: { label: 'Film session with you', icon: '🎥', desc: 'You show him exactly where he fits and how he’d be used.', pri: ['pt', 'coach'] },
  campus: { label: 'Campus & city tour', icon: '🏙️', desc: 'The quad, the student section, the best food in town.', pri: ['prestige', 'proximity'] },
  team: { label: 'Open gym with the team', icon: '🏀', desc: 'Pickup with your players. He sees what the locker room is really like.', pri: ['winning'] },
};
export const VISIT_ACT_KEYS = Object.keys(VISIT_ACTS) as VisitActivity[];

const name = (p: { first: string; last: string }) => `${p.first} ${p.last}`;
const posGroup = (pos: string) => (pos === 'PG' || pos === 'SG' ? 'g' : pos === 'SF' ? 'w' : 'b');
const seasonOk = (state: GameState, v: PlannedVisit) => v.season === state.season;

/** your planned visits this season */
export function plannedVisits(state: GameState): PlannedVisit[] {
  return (state.user.visits ?? []).filter((v) => seasonOk(state, v));
}
export function visitFor(state: GameState, recruitId: string): PlannedVisit | undefined {
  return plannedVisits(state).find((v) => v.recruitId === recruitId);
}
export function visitReportFor(state: GameState, recruitId: string): VisitReport | undefined {
  return (state.user.visitLog ?? []).find((r) => r.recruitId === recruitId && r.season === state.season);
}
/** is any human coach still waiting to host him? (he won't decide until the visit happens) */
export function visitPending(state: GameState, recruitId: string): boolean {
  return humanUsers(state).some((u) => (u.visits ?? []).some((v) => v.recruitId === recruitId && v.season === state.season));
}

/** your next home games a recruit could come to */
export function visitGames(state: GameState): { game: ScheduledGame; booked: number }[] {
  const uid = state.user.teamId;
  const planned = plannedVisits(state);
  return state.schedule
    .filter((g) => !g.played && g.home === uid && !g.neutral && (g.type === 'conf' || g.type === 'nc') && g.day >= state.day)
    .sort((a, b) => a.day - b.day).slice(0, 4)
    .map((game) => ({ game, booked: planned.filter((v) => v.gameId === game.id).length }));
}

// ---------------- the pieces of a visit ----------------
/** how good a host this player would be for this recruit */
export function hostFit(state: GameState, host: Player, r: Recruit): { pts: number; notes: string[]; risky: boolean } {
  const notes: string[] = [];
  let pts = 0;
  const t = host.traits;
  const top = topPriorities(r.priorities);
  if (t.includes('leader')) { pts += 3; notes.push('a leader'); }
  if (t.includes('glue')) { pts += 3; notes.push('everybody’s friend'); }
  if (t.includes('influencer')) { pts += 2; notes.push('knows everyone on campus'); }
  if (t.includes('coachable')) pts += 1;
  if (t.includes('scholar')) { pts += top.includes('academics') ? 3 : 1; if (top.includes('academics')) notes.push('a serious student, like him'); }
  if (t.includes('diva')) { pts -= 3; notes.push('makes it about himself'); }
  if (t.includes('hothead')) { pts -= 3; notes.push('a hothead'); }
  if (t.includes('mercenary')) { pts += top.includes('nil') ? 2 : -1; notes.push(top.includes('nil') ? 'talks NIL his language' : 'talks money all weekend'); }
  const mood = clamp((host.morale - 60) / 10, -4, 3);
  pts += mood;
  if (host.morale < 45) notes.push('unhappy here');
  else if (host.morale >= 80) notes.push('loves it here');
  if (host.state && host.state === r.state) { pts += 3; notes.push(`from ${r.state} too`); }
  if (posGroup(host.pos) === posGroup(r.pos)) {
    if (host.elig <= 1) { pts += 2; notes.push('leaving, and plays his spot'); }
    else if (host.cls === 'FR' || host.cls === 'SO') { pts -= 2; notes.push('would compete with him for minutes'); }
  }
  if (host.cls === 'JR' || host.cls === 'SR' || host.cls === 'GR') pts += 1;
  if (state.locker?.teamId === state.user.teamId && state.locker.captains.includes(host.id)) { pts += 2; notes.push('a captain'); }
  return { pts: clamp(Math.round(pts * 10) / 10, -8, 9), notes: notes.slice(0, 3), risky: t.includes('hothead') || t.includes('diva') || host.morale < 45 };
}
export function hostLabel(pts: number): { label: string; tone: 'good' | '' | 'gold' | 'bad' } {
  return pts >= 5 ? { label: 'Great host', tone: 'good' } : pts >= 2 ? { label: 'Good host', tone: 'good' } : pts >= -1 ? { label: 'Fine', tone: '' } : pts >= -4 ? { label: 'Risky', tone: 'gold' } : { label: 'Bad idea', tone: 'bad' };
}

/** how strong this stop is at your school (quality), and how much he cares (fit) */
export function activityFit(state: GameState, act: VisitActivity, r: Recruit): { quality: number; fit: number; cares: boolean; text: string } {
  const team = state.teams[state.user.teamId];
  const coach = state.coaches[state.user.coachId];
  const pb = state.build?.[team.id];
  const s = schoolEntry(r, team.id);
  const weight = Math.max(...VISIT_ACTS[act].pri.map((k) => r.priorities[k]));
  const fit = 0.5 + weight * 4.5;
  const cares = VISIT_ACTS[act].pri.some((k) => topPriorities(r.priorities).includes(k));
  let quality = 0, text = '';
  switch (act) {
    case 'facilities':
      quality = (team.facilities - 4) * 0.8;
      text = quality >= 3.5 ? 'His jaw dropped in the practice facility' : quality >= 1.5 ? 'The facilities held up fine' : 'The facilities looked dated next to the other places he’s seen';
      break;
    case 'booster': {
      const best = pb?.boosters.length ? Math.max(...pb.boosters.map((b) => b.mood)) : 55;
      quality = best >= 65 ? 4 : best >= 45 ? 2.5 : -2;
      if (s?.offered && s.nilOffer >= r.nilAsk) quality += 1;
      text = quality >= 4 ? 'The booster dinner went great: the collective made its case' : quality >= 2 ? 'A pleasant dinner with a booster' : 'The booster spent dinner complaining about the program';
      break;
    }
    case 'academics': {
      const ups = pb ? Math.max(0, pb.levels.academic - pb.start.academic) : 0;
      quality = (team.academics - 4) * 0.7 + ups * 0.8;
      text = quality >= 3 ? 'The academic side impressed his family' : quality >= 1 ? 'The academic meeting was solid' : 'The academic pitch fell flat';
      break;
    }
    case 'film':
      quality = 1.5 + (coach?.skills.tactics ?? 5) * 0.3 + (r.userPromise ? 1.5 : 0);
      text = r.userPromise ? `You showed him the ${r.userPromise === 'star' ? 'star' : r.userPromise} role on film, clip by clip` : quality >= 3.5 ? 'He lit up in the film room' : 'The film session was fine, but he wanted to hear about his role';
      break;
    case 'campus':
      quality = (team.market - 4) * 0.4 + (team.hype - 40) / 20;
      text = quality >= 3 ? 'Students recognized him on the quad and chanted his name' : quality >= 1 ? 'He liked the campus and the town' : 'A quiet campus on a quiet weekend';
      break;
    case 'team': {
      const edge = chemEdge(team.chem);
      quality = 1.5 + edge * 4 + clamp((team.record.w - team.record.l) * 0.1, -1, 1.5);
      text = edge >= 0.3 ? 'He fit right in at open gym: your guys were recruiting him harder than you were' : edge >= -0.2 ? 'Open gym with the team went fine' : 'At open gym your players barely spoke to each other. He noticed';
      break;
    }
  }
  return { quality: clamp(Math.round(quality * 10) / 10, -3, 5), fit: Math.round(fit * 100) / 100, cares, text };
}
export function qualityLabel(q: number): { label: string; tone: 'good' | '' | 'gold' | 'bad' } {
  return q >= 3.5 ? { label: 'A strength', tone: 'good' } : q >= 1.5 ? { label: 'Solid', tone: '' } : q >= 0 ? { label: 'Weak', tone: 'gold' } : { label: 'Could backfire', tone: 'bad' };
}

/** a rough read on the plan before the game is played */
export function visitForecast(state: GameState, r: Recruit, hostId: string, acts: VisitActivity[]): { pts: number; label: string; tone: 'good' | '' | 'gold' | 'bad' } {
  const host = state.players[hostId];
  let pts = BASE + chemEdge(state.teams[state.user.teamId].chem) * 3;
  if (host) pts += hostFit(state, host, r).pts;
  for (const a of acts) { const f = activityFit(state, a, r); pts += f.quality * f.fit; }
  return { pts, ...(pts >= 23 ? { label: 'Excellent plan', tone: 'good' as const } : pts >= 17 ? { label: 'Good plan', tone: 'good' as const } : pts >= 11 ? { label: 'Okay plan', tone: '' as const } : { label: 'Shaky plan', tone: 'gold' as const }) };
}

// ---------------- planning ----------------
export function planVisit(state: GameState, recruitId: string, gameId: string | null, hostId: string, acts: VisitActivity[]): { ok: boolean; msg: string } {
  const r = state.recruits[recruitId];
  const uid = state.user.teamId;
  if (!r) return { ok: false, msg: 'Recruit not found.' };
  if (r.committed) return { ok: false, msg: 'He has already committed.' };
  const s = schoolEntry(r, uid) ?? (() => { const x = { teamId: uid, interest: 0, offered: false, nilOffer: 0, visited: false, rel: 0 }; r.schools.push(x); return x; })();
  if (s.visited) return { ok: false, msg: 'He has already taken (or scheduled) his official visit.' };
  if (state.user.hours < VISIT_HOURS) return { ok: false, msg: `Not enough recruiting hours (${VISIT_HOURS}h needed).` };
  const host = state.players[hostId];
  if (!host || host.teamId !== uid) return { ok: false, msg: 'Pick one of your players to host him.' };
  const picks = [...new Set(acts)].filter((a) => a in VISIT_ACTS);
  if (picks.length !== 2) return { ok: false, msg: 'Pick two things to do on the visit.' };
  const planned = plannedVisits(state);
  if (gameId) {
    const g = visitGames(state).find((x) => x.game.id === gameId);
    if (!g) return { ok: false, msg: 'That game isn’t available for a visit.' };
    if (g.booked >= VISITORS_PER_GAME) return { ok: false, msg: `You’re already hosting ${VISITORS_PER_GAME} recruits that weekend.` };
    if (planned.some((v) => v.gameId === gameId && v.hostId === hostId)) return { ok: false, msg: `${host.first} is already hosting someone that weekend.` };
  }
  state.user.hours -= VISIT_HOURS;
  s.visited = true;
  const v: PlannedVisit = { recruitId, gameId, season: state.season, week: state.calendar[state.day]?.week ?? 0, hostId, acts: picks };
  if (!gameId) { resolveVisit(state, v); return { ok: true, msg: `${name(r)}'s visit is in the books.` }; }
  state.user.visits = [...planned, v];
  const g = state.schedule.find((x) => x.id === gameId)!;
  return { ok: true, msg: `${name(r)} will be in the building for the ${state.teams[g.away].school} game.` };
}

/** call off a planned visit (hours come back only in the week you scheduled it) */
export function cancelVisit(state: GameState, recruitId: string): { ok: boolean; msg: string } {
  const v = visitFor(state, recruitId);
  if (!v) return { ok: false, msg: 'No visit is scheduled.' };
  state.user.visits = plannedVisits(state).filter((x) => x !== v);
  const r = state.recruits[recruitId];
  const s = r && schoolEntry(r, state.user.teamId);
  if (s) s.visited = false;
  const refund = v.week === (state.calendar[state.day]?.week ?? 0);
  if (refund) state.user.hours += VISIT_HOURS;
  return { ok: true, msg: refund ? 'Visit cancelled. Your hours are back.' : 'Visit cancelled. The hours you spent setting it up are gone.' };
}

// ---------------- the weekend itself ----------------
/** after one of your home games: the recruits who were in the building */
export function resolveVisitsForGame(state: GameState, g: ScheduledGame, box: BoxScore) {
  const mine = plannedVisits(state).filter((v) => v.gameId === g.id);
  if (!mine.length) return;
  state.user.visits = plannedVisits(state).filter((v) => v.gameId !== g.id);
  for (const v of mine) resolveVisit(state, v, g, box);
}

function grade(total: number): string {
  return total >= 40 ? 'A+' : total >= 34 ? 'A' : total >= 28 ? 'B+' : total >= 22 ? 'B' : total >= 15 ? 'C' : total >= 7 ? 'D' : 'F';
}

function resolveVisit(state: GameState, v: PlannedVisit, g?: ScheduledGame, box?: BoxScore) {
  const r = state.recruits[v.recruitId];
  const uid = state.user.teamId;
  const team = state.teams[uid];
  const s = r && schoolEntry(r, uid);
  if (!r || !s || r.committed) return; // he committed somewhere before the trip
  const lines: VisitLine[] = [];
  const add = (icon: string, text: string, pts: number) => lines.push({ icon, text, pts: Math.round(pts * 10) / 10 });
  let report: Partial<VisitReport> = {};
  // the game
  if (g && box) {
    const us = g.home === uid ? box.hs : box.as, them = g.home === uid ? box.as : box.hs;
    const opp = state.teams[g.home === uid ? g.away : g.home];
    const won = us > them, margin = us - them;
    const ranked = !!opp.apRank;
    const rivalry = !!rivalryOf(state, g.home, g.away);
    report = { oppId: opp.id, won, score: `${us}-${them}` };
    add('📣', team.hype >= 70 ? `${team.arena} was rocking` : team.hype >= 45 ? 'A good crowd' : 'A half-empty arena', team.hype * 0.05);
    if (won) {
      let pts = 6, text = `You beat ${opp.school} ${us}-${them}`;
      if (ranked) { pts += 5; text = `You beat No. ${opp.apRank} ${opp.school} ${us}-${them}, and he was in the handshake line`; }
      if (rivalry) { pts += 3; text += ' in a rivalry game'; }
      if (margin >= 15) pts += 2;
      else if (margin <= 3 || (box.ot ?? 0) > 0) { pts += 2; text += '. The place went crazy at the buzzer'; }
      add('✅', text, pts);
    } else {
      let pts = -6, text = `You lost to ${opp.school} ${us}-${them} with him in the stands`;
      if (ranked) { pts += 3; text = `You lost to No. ${opp.apRank} ${opp.school} ${us}-${them}, but he saw a big-time atmosphere`; }
      else pts -= 2;
      if (rivalry) pts -= 2;
      if (margin <= -15) { pts -= 5; text += '. It was ugly'; }
      add('❌', text, pts);
    }
  } else {
    add('🗓️', 'A quiet weekend with no game: safe, but nothing to remember it by', 0);
  }
  // the host
  const host = state.players[v.hostId];
  if (host && host.teamId === uid) {
    const h = hostFit(state, host, r);
    let pts = h.pts, text = `${name(host)} hosted him${h.notes.length ? ` (${h.notes.join(', ')})` : ''}`;
    if (host.traits.includes('hothead') && rng.chance(0.25)) { pts -= 6; text = `${name(host)} got into it with someone at a party while hosting him`; }
    else if (host.morale < 45 && rng.chance(0.5)) { pts -= 4; text = `${name(host)} told him he’s thinking about transferring`; }
    else if (h.pts >= 5 && rng.chance(0.4)) { pts += 2; text = `${name(host)} and ${r.first} were inseparable all weekend`; }
    add(pts >= 0 ? '🤝' : '😬', text, pts);
    host.morale = clamp(host.morale + 2, 0, 100);
  } else {
    add('😬', 'His host wasn’t available, and a manager showed him around', -3);
  }
  // the itinerary
  for (const a of v.acts) {
    const f = activityFit(state, a, r);
    const pts = f.quality * f.fit;
    add(VISIT_ACTS[a].icon, f.cares && pts > 0 ? `${f.text}. It’s what he cares about most` : f.text, pts);
  }
  // the locker room
  const edge = chemEdge(team.chem);
  if (Math.abs(edge) >= 0.25) add(edge > 0 ? '🔥' : '💔', edge > 0 ? `He could feel it: this is a ${chemLabel(team.chem ?? 60).label.toLowerCase()} group` : `He picked up on a ${chemLabel(team.chem ?? 60).label.toLowerCase()} locker room`, edge * 3);
  const total = clamp(Math.round((BASE + lines.reduce((x, l) => x + l.pts, 0) + rng.normal(0, 2)) * 10) / 10, -15, 60);
  // what it does to the relationship
  const relBefore = s.rel;
  if (total >= 0) {
    const coach = state.coaches[state.user.coachId];
    const se = staffEffects(state);
    const skillMul = (1 + (coach?.skills.recruiting ?? 0) * 0.06) * se.relMul * (se.pipeline && r.state === se.pipeline ? se.pipelineBonus : 1);
    addRel(s, total * skillMul * (0.7 + r.priorities.coach * 3));
  } else {
    s.rel = clamp(s.rel + total, 0, 100);
  }
  r.userWeek.visit = true;
  s.interest = interestOf(state, r, s);
  r.schools.sort((a, b) => b.interest - a.interest);
  if (r.scouted < 100) r.scouted = clamp(r.scouted + 20, 0, 100);
  const rep: VisitReport = {
    season: state.season, day: state.day, recruitId: r.id, name: name(r), stars: r.stars, pos: r.pos,
    hostId: v.hostId, hostName: host ? name(host) : 'a team manager', ...report,
    lines, total, grade: grade(total), relBefore: Math.round(relBefore), relAfter: Math.round(s.rel),
  };
  state.user.visitLog = [rep, ...(state.user.visitLog ?? [])].slice(0, 25);
  state.user.moments.push({ kind: 'visit', report: rep });
}

/** a new season (or a new job): nothing carries over */
export function clearVisits(state: GameState) {
  state.user.visits = [];
}
