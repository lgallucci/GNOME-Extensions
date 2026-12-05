import {
    LEAGUES, attachLive, compactSchedule, golfScores, lastGame, lastPlayText, mlbLive, wrapLines, nextGame, pendingTeams, recentGames, scheduleExtras, teamScores, withNextGames,
} from '../extension/sports-scores@local/scores.js';

function assert(condition, message) {
    if (!condition)
        throw new Error(message);
}

for (const [league, count, sport] of [['NFL', 32, 'football/nfl'], ['MLB', 30, 'baseball/mlb']]) {
    const {teams, schedules} = LEAGUES[league];
    assert(teams.length === count && new Set(teams).size === count &&
        Object.keys(schedules).length === count &&
        new Set(Object.values(schedules)).size === count &&
        teams.every(team => schedules[team]?.startsWith(
            `https://site.api.espn.com/apis/site/v2/sports/${sport}/teams/`)),
    `${league} must have one unique schedule for every team`);
}
assert(LEAGUES.NFL.schedules['Green Bay Packers'].endsWith('/9/schedule') &&
    LEAGUES.MLB.schedules.Athletics.endsWith('/11/schedule'),
'Newly supported teams must use their ESPN schedule IDs');
const game = (away, home, state = 'post') => ({
    id: `${away}-${home}`,
    date: '2026-06-01T22:40:00Z',
    competitions: [{
        status: {type: {state, shortDetail: 'Final'}},
        competitors: [
            {homeAway: 'away', team: {
                displayName: away, abbreviation: 'AWY',
                logo: 'https://a.espncdn.com/away.png',
            }, score: '2'},
            {homeAway: 'home', team: {displayName: home, abbreviation: 'HME'}, score: '3'},
        ],
    }],
});

assert(teamScores({events: [game('Green Bay Packers', 'Other')]},
    ['Green Bay Packers'], Date.parse('2026-06-02T00:00:00Z')).length === 1,
'A newly supported team should match ESPN scoreboard games');

const data = {events: [
    game('Chicago Cubs', 'Chicago White Sox'),
    game('Other', 'Unrelated'),
]};
const games = teamScores(data, ['Chicago Cubs', 'Chicago White Sox'], Date.parse('2026-06-02T00:00:00Z'));
assert(games.length === 1 && games[0].away.abbreviation === 'AWY' &&
    games[0].away.score === '2' && games[0].away.logo === 'https://a.espncdn.com/away.png' &&
    games[0].home.abbreviation === 'HME' && games[0].home.score === '3' &&
    games[0].status === 'Final',
    'Favorite teams should match once, with scores and status');
assert(teamScores({events: []}, ['Chicago Bears']).length === 0,
    'Empty scoreboards should have no games');
const upcoming = teamScores({events: [game('Chicago Cubs', 'Other', 'pre')]}, ['Chicago Cubs']);
assert(upcoming[0].away.score === null && upcoming[0].home.score === null,
    'Upcoming games should not show placeholder scores');

const offseasonNow = Date.parse('2026-11-29T12:00:00Z');
const springTraining = {...game('Chicago Cubs', 'Other', 'pre'), date: '2027-02-19T20:05:00Z'};
const nearGame = {...springTraining, date: '2026-12-20T12:00:00Z'};
const beyondWindow = {...springTraining, date: '2026-12-20T12:00:00.001Z'};
assert(teamScores({events: [springTraining, beyondWindow, nearGame]},
    ['Chicago Cubs'], offseasonNow).length === 1,
'Upcoming scoreboard games should be shown only within three weeks, including the boundary');
assert(teamScores({events: [{...springTraining, competitions: [{
    ...springTraining.competitions[0], status: {type: {state: 'in', shortDetail: 'Live'}},
}]}]}, ['Chicago Cubs'], offseasonNow).length === 1,
'The upcoming-game window should not hide live games');
let badUpcomingDate = false;
try {
    teamScores({events: [{...springTraining, date: 'invalid'}]}, ['Chicago Cubs'], offseasonNow);
} catch (error) {
    badUpcomingDate = true;
}
assert(badUpcomingDate, 'An upcoming scoreboard game with an invalid date should fail explicitly');

const favorites = ['Chicago Cubs', 'Chicago White Sox', 'Chicago Bears'];
assert(pendingTeams(games, favorites).join() === favorites.join() &&
    pendingTeams(upcoming, favorites).join() === favorites.join(),
    'Teams without a game in progress should need their schedule');
const live = teamScores({events: [game('Chicago Cubs', 'Other', 'in')]}, ['Chicago Cubs']);
assert(pendingTeams(live, favorites).length === 2, 'A game in progress should not need a schedule');

const scheduled = (id, date, state, shortName = 'GB @ CHI') => ({
    id, date, shortName,
    competitions: [{
        status: {type: {state, shortDetail: '12/6 - 1:00 PM EST'}},
        competitors: [
            {homeAway: 'home', team: {logos: [{href: 'https://a.espncdn.com/chi.png'}]}},
            {homeAway: 'away', team: {logos: [{href: 'https://a.espncdn.com/gb.png'}]}},
        ],
    }],
});
const fullSchedule = {events: [
    {...scheduled('old', '2026-11-27T18:00:00Z', 'post'), unused: 'large response field'},
    scheduled('next', '2026-12-06T18:00:00Z', 'pre'),
]};
const compact = compactSchedule(fullSchedule);
assert(!('unused' in compact.events[0]) &&
    JSON.stringify(scheduleExtras(compact, 'Chicago Bears', [], Date.parse('2026-11-28T12:00:00Z'))) ===
    JSON.stringify(scheduleExtras(fullSchedule, 'Chicago Bears', [], Date.parse('2026-11-28T12:00:00Z'))),
    'Compacted schedules must discard unused fields while preserving displayed games');
const next = nextGame({events: [
    scheduled('3', '2026-12-13T18:00:00Z', 'pre', 'DET @ CHI'),
    scheduled('1', '2026-09-13T18:00:00Z', 'post'),
    scheduled('2', '2026-12-06T18:00:00Z', 'pre'),
]}, Date.parse('2026-11-28T00:00:00Z'));
assert(next.id === '2' && next.away.abbreviation === 'GB' && next.home.abbreviation === 'CHI' &&
    next.away.logo === 'https://a.espncdn.com/gb.png' && next.away.score === null &&
    next.home.score === null && next.next === true && !next.status.startsWith('Next'),
    'The earliest scheduled game should be the next game, without scores');
assert(nextGame({events: [scheduled('1', '2026-09-13T18:00:00Z', 'post')]}) === null,
    'A finished schedule has no next game');
assert(nextGame({events: [scheduled('1', '2026-12-06T18:00:00Z', 'pre')]},
    Date.parse('2026-11-01T00:00:00Z')) === null, 'A game over three weeks away should not be shown');
for (const bad of [{}, {events: [scheduled('1', '2026-12-06T18:00:00Z', 'pre', 'Unknown')]}]) {
    let failed = false;
    try {
        nextGame(bad);
    } catch (error) {
        failed = true;
    }
    assert(failed, 'A malformed schedule must fail instead of appearing to have no next game');
}

const final = (id, date) => {
    const event = scheduled(id, date, 'post');
    event.competitions[0].status.type.shortDetail = 'Final';
    event.competitions[0].competitors[0].score = {displayValue: '35'};
    event.competitions[0].competitors[1].score = {displayValue: '21'};
    return event;
};
const season = {events: [
    final('1', '2026-11-12T18:00:00Z'), final('2', '2026-11-27T18:00:00Z'),
    scheduled('3', '2026-12-06T18:00:00Z', 'pre'),
]};
const now = Date.parse('2026-11-28T00:00:00Z');
const previous = lastGame(season, now);
assert(previous.id === '2' && previous.away.score === '21' && previous.home.score === '35' &&
    previous.status.startsWith('Final · ') && previous.state === 'post',
    'The latest finished game should be the previous game, with scores');
assert(lastGame(season, Date.parse('2026-12-30T00:00:00Z')) === null,
    'A finished game older than yesterday should not be shown');

const localNow = new Date(2026, 10, 29, 12).getTime();
const yesterdayMidnight = new Date(2026, 10, 28).getTime();
const atBoundary = new Date(yesterdayMidnight).toISOString();
const beforeBoundary = new Date(yesterdayMidnight - 1).toISOString();
const tomorrow = new Date(2026, 10, 30).toISOString();
const scoreboardFinal = date => ({...game('Chicago Bears', 'Other'), date});
assert(teamScores({events: [scoreboardFinal(beforeBoundary), scoreboardFinal(atBoundary), scoreboardFinal(tomorrow)]},
    ['Chicago Bears'], localNow).length === 1,
    'Scoreboard finals should include yesterday starting at local midnight, but not other days');
assert(lastGame({events: [final('old', beforeBoundary)]}, localNow) === null &&
    lastGame({events: [final('recent', atBoundary), final('future', tomorrow)]}, localNow)?.id === 'recent',
    'Schedule finals should use the same local calendar-day cutoff');
assert(recentGames([{state: 'post', date: beforeBoundary}, {state: 'post', date: atBoundary},
    {state: 'in', date: beforeBoundary}], localNow).length === 2,
    'Cached finals should expire while live games remain visible');
let badFinalDate = false;
try {
    teamScores({events: [scoreboardFinal('invalid')]}, ['Chicago Bears'], localNow);
} catch (error) {
    badFinalDate = true;
}
assert(badFinalDate, 'A finished game with an invalid date should fail explicitly');

const asGame = (state, id) => teamScores(
    {events: [{...game('Chicago Bears', 'Other', state), id}]},
    ['Chicago Bears'], Date.parse('2026-06-02T00:00:00Z'))[0];
const bears = asGame('post', '2');
let extras = scheduleExtras(season, 'Chicago Bears', [], now);
assert(extras.previous.id === '2' && extras.next.id === '3',
    'A team with no game today should show its previous and next games');
extras = scheduleExtras(season, 'Chicago Bears', [bears], now);
assert(extras.previous === null && extras.next.id === '3',
    'A final on the scoreboard should replace the previous game from the schedule');
const stale = {events: [final('1', '2026-11-12T18:00:00Z'), scheduled('2', '2026-11-26T18:00:00Z', 'pre'),
    scheduled('3', '2026-12-06T18:00:00Z', 'pre')]};
extras = scheduleExtras(stale, 'Chicago Bears', [bears], now);
assert(extras.next.id === '3', 'A stale schedule must not offer a game that is over as the next game');
const today = asGame('pre', '3');
extras = scheduleExtras(season, 'Chicago Bears', [today], now);
assert(extras.previous.id === '2' && extras.next.id === '3',
    'A game that has not started should be the next game, after the previous final');
const order = withNextGames([today], {'Chicago Bears': extras});
assert(order.length === 2 && order[0].id === '2' && order[1] === today,
    'The previous final should come first and the scoreboard game should not repeat');

const withNext = withNextGames(games, {'Chicago Cubs': {next}});
assert(withNext.length === 2 && withNext[0] === games[0] && withNext[1] === next,
    'A finished game should stay visible beside the next game');
assert(withNextGames(games, {}).length === 1, 'A finished game should remain without a next game');
assert(withNextGames(games, {'Chicago Cubs': {next}, 'Chicago White Sox': {next}}).length === 2,
    'A next game shared by two favorites should appear once');

const liveFirst = asGame('in', 'live-1');
const liveSecond = asGame('in', 'live-2');
const finished = asGame('post', 'finished');
const ordered = withNextGames([today, liveFirst, finished, liveSecond], {
    'Chicago Cubs': {previous, next: {...next, id: 'next'}},
});
assert(ordered.map(item => item.id).join() === 'live-1,live-2,2,3,finished,next',
    'Live games should precede previous finals and other games, preserving their relative order');

const statsGame = (state, extra = {}) => ({
    gamePk: 5,
    status: {abstractGameState: state},
    teams: {away: {team: {name: 'Chicago Cubs'}, score: 4}, home: {team: {name: 'Other'}, score: 3}},
    linescore: {
        currentInningOrdinal: '7th', inningState: 'Bottom', outs: 1, balls: 2, strikes: 1,
        offense: {first: {}, third: {}, batter: {fullName: 'A Batter'}},
        defense: {pitcher: {fullName: 'A Pitcher'}},
    },
    ...extra,
});
const liveInfo = mlbLive({dates: [{games: [statsGame('Live'), statsGame('Final')]}]});
assert(liveInfo['Chicago Cubs'].status === 'Bottom 7th' &&
    JSON.stringify(liveInfo['Chicago Cubs'].situation) ===
        JSON.stringify({kind: 'baseball', bases: [true, false, true], balls: 2, strikes: 1, outs: 1}) &&
    liveInfo['Chicago Cubs'].atBat === 'AB: A Batter · P: A Pitcher' &&
    liveInfo['Chicago Cubs'].awayScore === '4' && liveInfo['Chicago Cubs'].homeScore === '3',
    'Live MLB details should include inning, outs, count, runners, and matchup');
const middle = mlbLive({dates: [{games: [statsGame('Live', {
    linescore: {currentInningOrdinal: '7th', inningState: 'Middle'},
})]}]});
assert(middle['Chicago Cubs'].status === 'Middle 7th' && middle['Chicago Cubs'].situation === null,
    'Between half innings there should be no count or runner details');
assert(Object.keys(mlbLive({dates: [{games: [statsGame('Live', {
    status: {abstractGameState: 'Live', statusCode: 'O', detailedState: 'Game Over'},
})]}]})).length === 0, 'A game that is over should not show live details');
const plays = description => ({result: {description}, about: {isComplete: true}});
assert(lastPlayText({liveData: {plays: {allPlays: [
    plays('Single to center.'), plays('Strikeout.'),
    {result: {description: 'Batter is up.'}, about: {isComplete: false}},
]}}}) === 'Strikeout.', 'The last play should be the last completed one');
assert(lastPlayText({liveData: {plays: {allPlays: []}}}) === null, 'No plays means no last play');
assert(wrapLines('aaa bbb ccc ddd', 7).join('|') === 'aaa bbb|ccc ddd' &&
    wrapLines('abcdefghijkl mn', 5).join('|') === 'abcdefghijkl|mn' && wrapLines('', 5).length === 0,
    'Text should wrap at word boundaries without dropping long words');
let badPlays = false;
try {
    lastPlayText({});
} catch (error) {
    badPlays = true;
}
assert(badPlays, 'A malformed game feed must fail');
assert(attachLive(live, {'Chicago Cubs': {...liveInfo['Chicago Cubs'], gamePk: 5}}, {5: 'Strikeout.'})[0]
    .details.at(-1) === 'Strikeout.', 'The last play should be attached to the details');
let badLive = false;
try {
    mlbLive({});
} catch (error) {
    badLive = true;
}
assert(badLive, 'A malformed live response must fail');
const merged = attachLive(live, liveInfo);
assert(merged[0].home.score === '3' && merged[0].situation.outs === 1 &&
    attachLive(games, liveInfo)[0] === games[0] && attachLive(live, null)[0] === live[0],
    'Live details should only replace games in progress');

const nflLive = teamScores({events: [{id: 'n1', competitions: [{
    status: {type: {state: 'in', shortDetail: '5:12 - 3rd'}},
    situation: {
        shortDownDistanceText: '2nd & 7', possessionText: 'GB 18', possession: '3', isRedZone: true,
        lastPlay: {text: 'Pass complete'},
    },
    competitors: [
        {homeAway: 'away', id: '9', team: {id: '9', displayName: 'Green Bay Packers', abbreviation: 'GB'}, score: '14'},
        {homeAway: 'home', id: '3', team: {id: '3', displayName: 'Chicago Bears', abbreviation: 'CHI'}, score: '17'},
    ],
}]}]}, ['Chicago Bears'])[0];
assert(JSON.stringify(nflLive.situation) === JSON.stringify({
    kind: 'football', downDistance: '2nd & 7', spot: 'GB 18', possession: 'CHI', redZone: true,
}) && nflLive.details[0] === 'Pass complete', 'A live football game should include its situation');
assert(teamScores({events: [{id: 'n2', date: new Date().toISOString(), competitions: [{
    status: {type: {state: 'post', shortDetail: 'Final'}},
    situation: {shortDownDistanceText: '1st & 10', possession: '3'},
    competitors: [
        {homeAway: 'away', team: {id: '9', displayName: 'Green Bay Packers', abbreviation: 'GB'}, score: '14'},
        {homeAway: 'home', team: {id: '3', displayName: 'Chicago Bears', abbreviation: 'CHI'}, score: '17'},
    ],
}]}]}, ['Chicago Bears'])[0].situation === undefined, 'A finished game should not show a situation');

const tournament = {events: [{
    name: 'Tournament',
    competitions: [{
        status: {type: {state: 'post', shortDetail: 'Complete'}},
        competitors: Array.from({length: 6}, (_, i) => ({
            athlete: {displayName: `Player ${i + 1}`}, score: `${-i}`,
        })),
    }],
}]};
const golf = golfScores(tournament);
assert(golf.length === 1 && golf[0].name === 'Tournament' && golf[0].status === 'Complete' &&
    golf[0].leaders.length === 5 && golf[0].leaders[0].name === 'Player 1' &&
    golf[0].leaders[0].score === '0' && golf[0].leaders[4].name === 'Player 5',
    'Golf should show the tournament and first five leaderboard entries');
assert(golfScores({events: []}).length === 0, 'Empty golf scoreboard should have no events');
assert(golfScores({events: [{name: 'Tournament', competitions: [{
    status: {type: {state: 'pre'}}, competitors: [],
}]}]}).length === 0, 'An empty leaderboard should not produce a tournament');
assert(golfScores({events: [{name: 'Tournament', competitions: [{
    status: {type: {state: 'pre'}},
}]}]}).length === 0, 'Scheduled tournaments may have no competitors');
assert(golfScores({events: [{name: 'Tournament', competitions: [{
    status: {type: {state: 'pre'}},
    competitors: [{athlete: {displayName: 'Player'}, score: '0'}],
}]}]}).length === 0, 'Scheduled tournaments should be hidden even with competitors');
assert(golfScores({events: [{name: 'Tournament', competitions: [{
    status: {type: {state: 'in'}},
    competitors: [{athlete: {displayName: 'Player'}, score: '--'}],
}]}]}).length === 0, 'A leaderboard with only placeholder scores should be hidden');
assert(golfScores({events: [
    {name: 'Upcoming', competitions: [{status: {type: {state: 'pre'}}}]},
    ...tournament.events,
]}).length === 1, 'A tournament with scores should remain visible alongside an upcoming event');

for (const parse of [data => teamScores(data, []), golfScores]) {
    let failed = false;
    try {
        parse({});
    } catch (error) {
        failed = error.message.includes('events list');
    }
    assert(failed, 'Malformed scoreboard must fail instead of appearing empty');
}
print('Sports score checks passed');
