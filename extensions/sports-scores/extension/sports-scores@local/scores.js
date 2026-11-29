export const LEAGUES = {
    NFL: {
        url: 'https://site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard',
        teams: ['Chicago Bears'],
    },
    MLB: {
        url: 'https://site.api.espn.com/apis/site/v2/sports/baseball/mlb/scoreboard',
        teams: ['Chicago Cubs', 'Chicago White Sox'],
    },
    PGA: {
        url: 'https://site.api.espn.com/apis/site/v2/sports/golf/pga/scoreboard',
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
    const lines = [];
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
        const score = team => state === 'pre' ? team.team.abbreviation :
            `${team.team.abbreviation} ${team.score ?? '-'}`;
        lines.push(`${score(away)} at ${score(home)} | ${statusOf(event, competition)}`);
    }
    return lines.length ? lines : ['No favorite-team games in this scoreboard'];
}

export function golfScores(data) {
    const events = eventsFrom(data);
    if (!events.length)
        return ['No PGA Tour event in this scoreboard'];
    const lines = [];
    for (const event of events) {
        const competition = event.competitions?.[0];
        if (!competition || !event.name)
            throw new Error('Tournament has invalid leaderboard');
        lines.push(`${event.name} | ${statusOf(event, competition)}`);
        if (competition.competitors == null &&
            (competition.status?.type ?? event.status?.type)?.state === 'pre') {
            lines.push('Leaderboard not available');
            continue;
        }
        if (!Array.isArray(competition.competitors))
            throw new Error('Tournament has invalid leaderboard');
        const leaders = competition.competitors.slice(0, 5);
        if (!leaders.length) {
            lines.push('Leaderboard not available');
            continue;
        }
        for (const player of leaders) {
            const name = player.athlete?.displayName;
            if (!name)
                throw new Error('Leaderboard has an invalid player');
            lines.push(`${name}  ${player.score ?? '-'}`);
        }
    }
    return lines;
}
