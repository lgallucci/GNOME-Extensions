const PREVIEW_NFL = false;
const PREVIEW_MLB = false;
const PREVIEW_PGA = false;

export const LEAGUES = {
    NFL: {
        teams: [
            'Arizona Cardinals', 'Atlanta Falcons', 'Baltimore Ravens', 'Buffalo Bills',
            'Carolina Panthers', 'Chicago Bears', 'Cincinnati Bengals', 'Cleveland Browns',
            'Dallas Cowboys', 'Denver Broncos', 'Detroit Lions', 'Green Bay Packers',
            'Houston Texans', 'Indianapolis Colts', 'Jacksonville Jaguars', 'Kansas City Chiefs',
            'Las Vegas Raiders', 'Los Angeles Chargers', 'Los Angeles Rams', 'Miami Dolphins',
            'Minnesota Vikings', 'New England Patriots', 'New Orleans Saints', 'New York Giants',
            'New York Jets', 'Philadelphia Eagles', 'Pittsburgh Steelers', 'San Francisco 49ers',
            'Seattle Seahawks', 'Tampa Bay Buccaneers', 'Tennessee Titans', 'Washington Commanders',
        ],
        preview: PREVIEW_NFL,
    },
    MLB: {
        teams: [
            'Arizona Diamondbacks', 'Athletics', 'Atlanta Braves', 'Baltimore Orioles',
            'Boston Red Sox', 'Chicago Cubs', 'Chicago White Sox', 'Cincinnati Reds',
            'Cleveland Guardians', 'Colorado Rockies', 'Detroit Tigers', 'Houston Astros',
            'Kansas City Royals', 'Los Angeles Angels', 'Los Angeles Dodgers', 'Miami Marlins',
            'Milwaukee Brewers', 'Minnesota Twins', 'New York Mets', 'New York Yankees',
            'Philadelphia Phillies', 'Pittsburgh Pirates', 'San Diego Padres', 'San Francisco Giants',
            'Seattle Mariners', 'St. Louis Cardinals', 'Tampa Bay Rays', 'Texas Rangers',
            'Toronto Blue Jays', 'Washington Nationals',
        ],
        preview: PREVIEW_MLB,
    },
    PGA: {preview: PREVIEW_PGA},
};
