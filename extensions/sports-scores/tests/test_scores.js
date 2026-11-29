import {golfScores, teamScores} from '../extension/sports-scores@local/scores.js';

function assert(condition, message) {
    if (!condition)
        throw new Error(message);
}

const game = (away, home, state = 'post') => ({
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

const data = {events: [
    game('Chicago Cubs', 'Chicago White Sox'),
    game('Other', 'Unrelated'),
]};
const games = teamScores(data, ['Chicago Cubs', 'Chicago White Sox']);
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
