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
    },
    MLB: {
        url: 'https://site.api.espn.com/apis/site/v2/sports/baseball/mlb/scoreboard',
        teams: ['Chicago Cubs', 'Chicago White Sox'],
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
            return date.toLocaleString(undefined, {
                month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
            });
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
        games.push({away: describe(away), home: describe(home),
            status: statusOf(event, competition)});
    }
    return games;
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
