const PREVIEW_MLB = false;
const PREVIEW_PGA = false;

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
    status: 'Top 7th',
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
        games.push({id: event.id, state, teams: [away.team.displayName, home.team.displayName],
            away: describe(away), home: describe(home), status: statusOf(event, competition)});
    }
    return games;
}

export function pendingTeams(games, teams) {
    return teams.filter(team =>
        !games.some(game => game.state !== 'post' && game.teams.includes(team)));
}

const NEXT_GAME_WINDOW_MS = 21 * 24 * 60 * 60 * 1000;

export function nextGame(data, now = Date.now()) {
    if (!data || !Array.isArray(data.events))
        throw new Error('Schedule response has no events list');
    const event = data.events
        .filter(item => item.competitions?.[0]?.status?.type?.state === 'pre')
        .sort((a, b) => new Date(a.date) - new Date(b.date))[0];
    if (!event || new Date(event.date) - now > NEXT_GAME_WINDOW_MS)
        return null;
    const competition = event.competitions[0];
    const away = competition.competitors?.find(team => team.homeAway === 'away');
    const home = competition.competitors?.find(team => team.homeAway === 'home');
    // Schedule competitors omit abbreviations, but shortName is "AWAY @ HOME".
    const [awayName, homeName] = String(event.shortName).split(/\s+(?:@|VS)\s+/i);
    if (!away || !home || !awayName || !homeName)
        throw new Error('Scheduled game has invalid teams');
    const describe = (team, abbreviation) => ({
        abbreviation, logo: team.team?.logos?.[0]?.href, score: null,
    });
    return {id: event.id, state: 'pre', next: true, teams: [], away: describe(away, awayName),
        home: describe(home, homeName), status: statusOf(event, competition)};
}

// Finished games are replaced by their team's next game once it is known.
export function withNextGames(games, nextByTeam) {
    const shown = [...games];
    const ids = new Set(shown.map(game => game.id));
    for (const game of Object.values(nextByTeam)) {
        if (game && !ids.has(game.id)) {
            ids.add(game.id);
            shown.push(game);
        }
    }
    return shown;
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
