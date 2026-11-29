const PREVIEW_NFL = false;
const PREVIEW_MLB = false;
const PREVIEW_PGA = false;

export const NFL_PREVIEW_DATA = [{
    away: {
        abbreviation: 'GB',
        logo: 'https://a.espncdn.com/i/teamlogos/nfl/500/scoreboard/gb.png',
        score: '14',
    },
    home: {
        abbreviation: 'CHI',
        logo: 'https://a.espncdn.com/i/teamlogos/nfl/500/scoreboard/chi.png',
        score: '17',
    },
    status: '5:12 - 3rd Quarter',
    situation: {
        kind: 'football', downDistance: '2nd & 7', spot: 'GB 18', possession: 'CHI', redZone: true,
    },
    details: ['C.Williams pass short right to D.Moore for 12 yards'],
}];

export const MLB_PREVIEW_DATA = [{
    away: {
        abbreviation: 'CHC',
        logo: 'https://a.espncdn.com/i/teamlogos/mlb/500/scoreboard/chc.png',
        score: '4',
    },
    home: {
        abbreviation: 'CWS',
        logo: 'https://a.espncdn.com/i/teamlogos/mlb/500/scoreboard/chw.png',
        score: '3',
    },
    status: 'Bottom 7th',
    situation: {kind: 'baseball', bases: [true, false, true], balls: 2, strikes: 1, outs: 1},
    atBat: 'AB: Seiya Suzuki · P: Garrett Crochet',
    details: ['Ian Happ doubles (24) on a line drive to left fielder Andrew Benintendi.'],
}];

export const PGA_PREVIEW_DATA = [{
    name: 'Sample Invitational',
    status: 'Round 3',
    leaders: [
        {name: 'Alex Parker', score: '-12'},
        {name: 'Jordan Lee', score: '-10'},
        {name: 'Taylor Brooks', score: '-8'},
        {name: 'Sam Rivera', score: '-6'},
        {name: 'Casey Mitchell', score: '-4'},
    ],
}];

export const LEAGUES = {
    NFL: {
        url: 'https://site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard',
        teams: ['Chicago Bears'],
        preview: PREVIEW_NFL ? NFL_PREVIEW_DATA : null,
        schedules: {
            'Chicago Bears': 'https://site.api.espn.com/apis/site/v2/sports/football/nfl/teams/3/schedule',
        },
    },
    MLB: {
        url: 'https://site.api.espn.com/apis/site/v2/sports/baseball/mlb/scoreboard',
        teams: ['Chicago Cubs', 'Chicago White Sox'],
        schedules: {
            'Chicago Cubs': 'https://site.api.espn.com/apis/site/v2/sports/baseball/mlb/teams/16/schedule',
            'Chicago White Sox': 'https://site.api.espn.com/apis/site/v2/sports/baseball/mlb/teams/4/schedule',
        },
        liveUrl: 'https://statsapi.mlb.com/api/v1/schedule?sportId=1&teamId=112,145&hydrate=linescore',
        playUrl: gamePk => `https://statsapi.mlb.com/api/v1.1/game/${gamePk}/feed/live` +
            '?fields=liveData,plays,allPlays,result,description,about,isComplete',
        preview: PREVIEW_MLB ? MLB_PREVIEW_DATA : null,
    },
    PGA: {
        url: 'https://site.api.espn.com/apis/site/v2/sports/golf/pga/scoreboard',
        preview: PREVIEW_PGA ? PGA_PREVIEW_DATA : null,
    },
};

function eventsFrom(data) {
    if (!data || !Array.isArray(data.events))
        throw new Error('Scoreboard response has no events list');
    return data.events;
}

function statusOf(event, competition) {
    const type = competition.status?.type ?? event.status?.type;
    if (!type || typeof type.state !== 'string')
        throw new Error('Event has no valid status');
    if (type.state === 'pre') {
        const date = new Date(event.date);
        if (!Number.isNaN(date.getTime()))
            return date.toLocaleString(undefined, type.shortDetail === 'TBD' ?
                {month: 'short', day: 'numeric'} :
                {month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit'});
    }
    return type.shortDetail || type.detail || type.description || type.state;
}

function footballSituation(raw, away, home) {
    if (!raw)
        return null;
    const owner = [away, home].find(team =>
        raw.possession != null && String(team.team.id ?? team.id) === String(raw.possession));
    const downDistance = raw.shortDownDistanceText ?? raw.downDistanceText ?? '';
    if (!downDistance && !owner)
        return null;
    return {
        kind: 'football',
        downDistance,
        spot: raw.possessionText ?? '',
        possession: owner?.team.abbreviation ?? null,
        redZone: Boolean(raw.isRedZone),
    };
}

export function teamScores(data, teams) {
    const games = [];
    for (const event of eventsFrom(data)) {
        const competition = event.competitions?.[0];
        if (!competition || !Array.isArray(competition.competitors))
            throw new Error('Event has no competitors');
        const competitors = competition.competitors;
        if (!competitors.some(team => teams.includes(team.team?.displayName)))
            continue;
        const away = competitors.find(team => team.homeAway === 'away');
        const home = competitors.find(team => team.homeAway === 'home');
        if (!away?.team?.abbreviation || !home?.team?.abbreviation)
            throw new Error('Game has invalid teams');
        const state = (competition.status?.type ?? event.status?.type)?.state;
        const describe = team => ({
            abbreviation: team.team.abbreviation,
            logo: team.team.logo,
            score: state === 'pre' ? null : team.score ?? '-',
        });
        const game = {id: event.id, state, teams: [away.team.displayName, home.team.displayName],
            away: describe(away), home: describe(home), status: statusOf(event, competition)};
        if (state === 'in') {
            const situation = footballSituation(competition.situation, away, home);
            if (situation) {
                game.situation = situation;
                const lastPlay = competition.situation.lastPlay?.text;
                game.details = lastPlay ? [lastPlay] : [];
            }
        }
        games.push(game);
    }
    return games;
}

// Teams that need their schedule: everyone without a game in progress.
export function pendingTeams(games, teams) {
    return teams.filter(team =>
        !games.some(game => game.state === 'in' && game.teams.includes(team)));
}

const GAME_WINDOW_MS = 21 * 24 * 60 * 60 * 1000;

function scheduledGame(event, state, scoreOf, status) {
    const competition = event.competitions[0];
    const away = competition.competitors?.find(team => team.homeAway === 'away');
    const home = competition.competitors?.find(team => team.homeAway === 'home');
    // Schedule competitors omit abbreviations, but shortName is "AWAY @ HOME".
    const [awayName, homeName] = String(event.shortName).split(/\s+(?:@|VS)\s+/i);
    if (!away || !home || !awayName || !homeName)
        throw new Error('Scheduled game has invalid teams');
    const describe = (team, abbreviation) => ({
        abbreviation, logo: team.team?.logos?.[0]?.href, score: scoreOf(team),
    });
    return {id: event.id, state, teams: [], away: describe(away, awayName),
        home: describe(home, homeName), status};
}

function scheduleEvents(data, state, skip) {
    if (!data || !Array.isArray(data.events))
        throw new Error('Schedule response has no events list');
    return data.events
        .filter(item => item.competitions?.[0]?.status?.type?.state === state &&
            !skip.has(item.id))
        .sort((a, b) => new Date(a.date) - new Date(b.date));
}

export function nextGame(data, now = Date.now(), skip = new Set()) {
    const event = scheduleEvents(data, 'pre', skip)[0];
    if (!event || new Date(event.date) - now > GAME_WINDOW_MS)
        return null;
    return {...scheduledGame(event, 'pre', () => null,
        statusOf(event, event.competitions[0])), next: true};
}

export function lastGame(data, now = Date.now(), skip = new Set()) {
    const event = scheduleEvents(data, 'post', skip).at(-1);
    if (!event || now - new Date(event.date) > GAME_WINDOW_MS)
        return null;
    const competition = event.competitions[0];
    const date = new Date(event.date).toLocaleDateString(undefined,
        {month: 'short', day: 'numeric'});
    return scheduledGame(event, 'post',
        team => String(team.score?.displayValue ?? team.score?.value ?? '-'),
        `${competition.status.type.shortDetail || 'Final'} · ${date}`);
}

// The previous final and next game for a team without a game in progress. Games on the
// scoreboard win over the schedule, which may be cached and out of date.
export function scheduleExtras(data, team, games, now = Date.now()) {
    const mine = games.filter(game => game.teams.includes(team));
    const skip = new Set(mine.filter(game => game.state !== 'pre').map(game => game.id));
    return {
        previous: mine.some(game => game.state === 'post') ? null : lastGame(data, now, skip),
        next: nextGame(data, now, skip),
    };
}

// Shows each team's previous final before, and next game after, the scoreboard games.
export function withNextGames(games, extrasByTeam) {
    const ids = new Set(games.map(game => game.id));
    const extras = key => Object.values(extrasByTeam)
        .map(extra => extra?.[key])
        .filter(game => {
            if (!game || ids.has(game.id))
                return false;
            ids.add(game.id);
            return true;
        });
    const previous = extras('previous');
    const next = extras('next');
    return [...previous, ...games, ...next];
}

// Parses the MLB Stats API schedule (with linescore) into live details keyed by away team.
export function mlbLive(data) {
    if (!data || !Array.isArray(data.dates))
        throw new Error('Schedule response has no dates list');
    const live = {};
    for (const date of data.dates) {
        for (const game of date.games ?? []) {
            const line = game.linescore;
            const away = game.teams?.away;
            const home = game.teams?.home;
            // MLB reports "Game Over" while the game is still technically live.
            if (game.status?.abstractGameState !== 'Live' || game.status.statusCode === 'O' ||
                !line || !away?.team?.name || !home)
                continue;
            let situation = null;
            let atBat = null;
            if (['Top', 'Bottom'].includes(line.inningState)) {
                situation = {
                    kind: 'baseball',
                    bases: ['first', 'second', 'third'].map(base => Boolean(line.offense?.[base])),
                    balls: line.balls ?? 0,
                    strikes: line.strikes ?? 0,
                    outs: line.outs ?? 0,
                };
                const batter = line.offense?.batter?.fullName;
                const pitcher = line.defense?.pitcher?.fullName;
                if (batter && pitcher)
                    atBat = `AB: ${batter} · P: ${pitcher}`;
            }
            live[away.team.name] = {
                gamePk: game.gamePk,
                awayScore: String(away.score ?? 0),
                homeScore: String(home.score ?? 0),
                status: `${line.inningState} ${line.currentInningOrdinal}`,
                situation,
                atBat,
            };
        }
    }
    return live;
}

// Replaces ESPN's status and scores for games in progress with the fresher MLB details.
// Splits text into lines of at most `width` characters so the card height is known up front.
export function wrapLines(text, width) {
    const lines = [];
    let line = '';
    for (const word of String(text).split(/\s+/).filter(Boolean)) {
        if (line && line.length + 1 + word.length > width) {
            lines.push(line);
            line = word;
        } else {
            line = line ? `${line} ${word}` : word;
        }
    }
    if (line)
        lines.push(line);
    return lines;
}

export function lastPlayText(data) {
    const plays = data?.liveData?.plays?.allPlays;
    if (!Array.isArray(plays))
        throw new Error('Game feed has no plays list');
    return plays.findLast(play => play.about?.isComplete && play.result?.description)
        ?.result.description ?? null;
}

export function attachLive(games, live, lastPlays = {}) {
    return games.map(game => {
        const info = game.state === 'in' && live?.[game.teams[0]];
        if (!info)
            return game;
        return {
            ...game,
            away: {...game.away, score: info.awayScore},
            home: {...game.home, score: info.homeScore},
            status: info.status,
            situation: info.situation,
            atBat: info.atBat,
            details: lastPlays[info.gamePk] ? [lastPlays[info.gamePk]] : [],
        };
    });
}

export function golfScores(data) {
    const events = eventsFrom(data);
    const tournaments = [];
    for (const event of events) {
        const competition = event.competitions?.[0];
        if (!competition || !event.name)
            throw new Error('Tournament has invalid leaderboard');
        const tournament = {name: event.name, status: statusOf(event, competition), leaders: []};
        const state = (competition.status?.type ?? event.status?.type)?.state;
        if (competition.competitors == null &&
            state === 'pre')
            continue;
        if (!Array.isArray(competition.competitors))
            throw new Error('Tournament has invalid leaderboard');
        if (state === 'pre')
            continue;
        const leaders = competition.competitors.slice(0, 5);
        for (const player of leaders) {
            const name = player.athlete?.displayName;
            if (!name)
                throw new Error('Leaderboard has an invalid player');
            tournament.leaders.push({name, score: player.score ?? '-'});
        }
        if (leaders.some(player => player.score != null &&
            player.score !== '' && player.score !== '-' && player.score !== '--'))
            tournaments.push(tournament);
    }
    return tournaments;
}
