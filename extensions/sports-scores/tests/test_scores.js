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
            {homeAway: 'away', team: {displayName: away, abbreviation: 'AWY'}, score: '2'},
            {homeAway: 'home', team: {displayName: home, abbreviation: 'HME'}, score: '3'},
        ],
    }],
});

const data = {events: [
    game('Chicago Cubs', 'Chicago White Sox'),
    game('Other', 'Unrelated'),
]};
const lines = teamScores(data, ['Chicago Cubs', 'Chicago White Sox']);
assert(lines.length === 1 && lines[0] === 'AWY 2 at HME 3 | Final',
    'Favorite teams should match once, with scores and status');
assert(teamScores({events: []}, ['Chicago Bears'])[0].includes('No favorite-team'),
    'Empty scoreboards should be explicit');
const upcoming = teamScores({events: [game('Chicago Cubs', 'Other', 'pre')]}, ['Chicago Cubs']);
assert(!upcoming[0].includes('AWY 2') && !upcoming[0].includes('HME 3'),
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
assert(golf.length === 6 && golf[1] === 'Player 1  0' && golf[5].includes('Player 5'),
    'Golf should show the tournament and first five leaderboard entries');
assert(golfScores({events: []})[0].includes('No PGA'), 'Empty golf scoreboard should be explicit');
assert(golfScores({events: [{name: 'Tournament', competitions: [{
    status: {type: {state: 'pre'}}, competitors: [],
}]}]})[1] === 'Leaderboard not available', 'Empty leaderboard should be explicit');
assert(golfScores({events: [{name: 'Tournament', competitions: [{
    status: {type: {state: 'pre'}},
}]}]})[1] === 'Leaderboard not available', 'Scheduled tournaments may have no competitors');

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
