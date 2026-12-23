using System.Collections.Concurrent;
using System.Text.Json;
using System.Text.Json.Nodes;

internal sealed class SportsController
{
    private readonly HttpClient _client;
    private readonly ScoreFormatter _formatter;
    private readonly SportsCommand _command;
    private readonly Dictionary<string, (DateTimeOffset Time, JsonNode Data)> _schedules = new();
    private readonly ConcurrentDictionary<string, List<GameView>> _games = new();
    private readonly ConcurrentDictionary<string, object> _results = new();
    private readonly ConcurrentDictionary<string, byte> _failed = new();
    private readonly Dictionary<string, (GameView? Previous, GameView? Next)> _extras = new();
    private readonly Dictionary<string, LiveGame> _mlbLive = new();
    private readonly Dictionary<long, string> _lastPlays = new();
    private readonly SemaphoreSlim _scheduleLimit = new(4);
    private readonly JsonSerializerOptions _json = new(JsonSerializerDefaults.Web);
    private readonly Dictionary<string, Dictionary<string, int>> _teamIds = new()
    {
        ["NFL"] = new()
        {
            ["Arizona Cardinals"] = 22, ["Atlanta Falcons"] = 1, ["Baltimore Ravens"] = 33,
            ["Buffalo Bills"] = 2, ["Carolina Panthers"] = 29, ["Chicago Bears"] = 3,
            ["Cincinnati Bengals"] = 4, ["Cleveland Browns"] = 5, ["Dallas Cowboys"] = 6,
            ["Denver Broncos"] = 7, ["Detroit Lions"] = 8, ["Green Bay Packers"] = 9,
            ["Houston Texans"] = 34, ["Indianapolis Colts"] = 11, ["Jacksonville Jaguars"] = 30,
            ["Kansas City Chiefs"] = 12, ["Las Vegas Raiders"] = 13, ["Los Angeles Chargers"] = 24,
            ["Los Angeles Rams"] = 14, ["Miami Dolphins"] = 15, ["Minnesota Vikings"] = 16,
            ["New England Patriots"] = 17, ["New Orleans Saints"] = 18, ["New York Giants"] = 19,
            ["New York Jets"] = 20, ["Philadelphia Eagles"] = 21, ["Pittsburgh Steelers"] = 23,
            ["San Francisco 49ers"] = 25, ["Seattle Seahawks"] = 26, ["Tampa Bay Buccaneers"] = 27,
            ["Tennessee Titans"] = 10, ["Washington Commanders"] = 28,
        },
        ["MLB"] = new()
        {
            ["Arizona Diamondbacks"] = 29, ["Athletics"] = 11, ["Atlanta Braves"] = 15,
            ["Baltimore Orioles"] = 1, ["Boston Red Sox"] = 2, ["Chicago Cubs"] = 16,
            ["Chicago White Sox"] = 4, ["Cincinnati Reds"] = 17, ["Cleveland Guardians"] = 5,
            ["Colorado Rockies"] = 27, ["Detroit Tigers"] = 6, ["Houston Astros"] = 18,
            ["Kansas City Royals"] = 7, ["Los Angeles Angels"] = 3, ["Los Angeles Dodgers"] = 19,
            ["Miami Marlins"] = 28, ["Milwaukee Brewers"] = 8, ["Minnesota Twins"] = 9,
            ["New York Mets"] = 21, ["New York Yankees"] = 10, ["Philadelphia Phillies"] = 22,
            ["Pittsburgh Pirates"] = 23, ["San Diego Padres"] = 25, ["San Francisco Giants"] = 26,
            ["Seattle Mariners"] = 12, ["St. Louis Cardinals"] = 24, ["Tampa Bay Rays"] = 30,
            ["Texas Rangers"] = 13, ["Toronto Blue Jays"] = 14, ["Washington Nationals"] = 20,
        },
    };

    public SportsController(HttpClient client, SportsCommand command, ScoreFormatter? formatter = null)
    {
        _client = client;
        _command = command;
        _formatter = formatter ?? new ScoreFormatter();
        if (command.Teams is null || command.Preview is null ||
            command.Teams.Any(team => team is null) ||
            command.Preview.Any(league => league is not ("NFL" or "MLB" or "PGA")))
            throw new ArgumentException("Invalid sports settings.");
    }

    public async Task RunAsync(CancellationToken cancellationToken)
    {
        await RefreshAsync(true, cancellationToken);
        using var timer = new PeriodicTimer(TimeSpan.FromSeconds(30));
        var ticks = 0;
        while (await timer.WaitForNextTickAsync(cancellationToken))
        {
            ticks++;
            var full = ticks % 10 == 0;
            await RefreshAsync(full, cancellationToken);
        }
    }

    public async Task RefreshAsync(bool full, CancellationToken cancellationToken)
    {
        lock (_schedules)
        {
            foreach (var key in _schedules.Where(item => DateTimeOffset.UtcNow - item.Value.Time >= TimeSpan.FromHours(1))
                .Select(item => item.Key).ToArray())
                _schedules.Remove(key);
        }
        await Task.WhenAll(new[] { "NFL", "MLB", "PGA" }.Select(async name =>
        {
            if (!full && !_failed.ContainsKey(name) && (name == "PGA" || !_games.TryGetValue(name, out var games) ||
                !games.Any(game => game.State == "in")))
                return;
            try
            {
                var view = await FetchLeagueAsync(name, cancellationToken);
                _results[name] = view.Results!;
                if (view.Error)
                    _failed[name] = 0;
                else
                    _failed.TryRemove(name, out _);
                Console.WriteLine(JsonSerializer.Serialize(view, _json));
            }
            catch (Exception ex) when (ex is HttpRequestException or JsonException or InvalidDataException or IOException)
            {
                Console.Error.WriteLine($"Sports Scores: {name} update failed: {ex.Message}");
                _failed[name] = 0;
                object? prior = _results.GetValueOrDefault(name);
                if (prior is List<GameView> previous)
                    prior = previous.Where(game => game.State != "post" || _formatter.RecentFinal(game.Date)).ToList();
                if (prior is List<TournamentView> tournaments)
                    prior = tournaments.Where(tournament =>
                        tournament.EndDate is null || _formatter.RecentTournament(tournament.EndDate.Value)).ToList();
                Console.WriteLine(JsonSerializer.Serialize(new LeagueView(name, prior, true), _json));
            }
        }));
    }

    private async Task<LeagueView> FetchLeagueAsync(string name, CancellationToken cancellationToken)
    {
        if (_command.Preview.Contains(name))
            return new LeagueView(name, Preview(name), false, true);
        var sport = name switch { "NFL" => "football/nfl", "MLB" => "baseball/mlb", _ => "golf/pga" };
        var teams = name == "PGA" ? [] : _command.Teams.Where(_teamIds[name].ContainsKey).Distinct().ToArray();
        if (name != "PGA" && teams.Length == 0)
        {
            _games[name] = [];
            return new LeagueView(name, new List<GameView>(), false);
        }
        var board = await FetchJsonAsync($"https://site.api.espn.com/apis/site/v2/sports/{sport}/scoreboard", cancellationToken);
        if (name == "PGA")
            return new LeagueView(name, _formatter.GolfScores(board), false);

        var games = _formatter.TeamScores(board, teams);
        _games[name] = games;
        if (name == "MLB")
            await UpdateLiveAsync(games, cancellationToken);

        var pendingTeams = teams.Where(team => !games.Any(game =>
            game.State == "in" && game.Teams.Contains(team))).ToArray();
        var requests = pendingTeams.Select(async team =>
        {
            await _scheduleLimit.WaitAsync(cancellationToken);
            try
            {
                var schedule = await GetScheduleAsync(name, sport, team, cancellationToken);
                return (Team: team, Value: ((GameView? Previous, GameView? Next)?)_formatter.ScheduleExtras(schedule, team, games));
            }
            catch (Exception ex) when (ex is HttpRequestException or JsonException or InvalidDataException or IOException)
            {
                Console.Error.WriteLine($"Sports Scores: {name} schedule update failed: {ex.Message}");
                return (Team: team, Value: ((GameView? Previous, GameView? Next)?)null);
            }
            finally { _scheduleLimit.Release(); }
        });
        var updates = await Task.WhenAll(requests);
        List<(GameView? Previous, GameView? Next)> extras;
        lock (_extras)
        {
            foreach (var key in _extras.Keys.Where(key => key.StartsWith(name + ":") &&
                !pendingTeams.Contains(key[(name.Length + 1)..])).ToArray())
                _extras.Remove(key);
            foreach (var (team, value) in updates)
                if (value is not null)
                    _extras[$"{name}:{team}"] = value.Value;
            extras = pendingTeams.Select(team =>
            {
                var extra = _extras.GetValueOrDefault($"{name}:{team}");
                var mine = games.Where(game => game.Teams.Contains(team)).ToArray();
                var previous = extra.Previous is not null && _formatter.RecentFinal(extra.Previous.Date) &&
                    !mine.Any(game => game.State == "post") ? extra.Previous : null;
                var next = extra.Next is not null && !mine.Any(game =>
                    game.State != "pre" && game.Id == extra.Next.Id) ? extra.Next : null;
                return (previous, next);
            }).ToList();
        }

        var ids = games.Select(game => game.Id).ToHashSet();
        var combined = new List<GameView>(games.Where(game => game.State == "in"));
        foreach (var extra in extras)
            if (extra.Previous is not null && ids.Add(extra.Previous.Id))
                combined.Add(extra.Previous);
        combined.AddRange(games.Where(game => game.State != "in"));
        foreach (var extra in extras)
            if (extra.Next is not null && ids.Add(extra.Next.Id))
                combined.Add(extra.Next);
        return new LeagueView(name, combined, updates.Any(update => update.Value is null));
    }

    private async Task<JsonNode> GetScheduleAsync(string name, string sport, string team, CancellationToken cancellationToken)
    {
        var key = $"{name}:{team}";
        lock (_schedules)
        {
            if (_schedules.TryGetValue(key, out var cached) && DateTimeOffset.UtcNow - cached.Time < TimeSpan.FromHours(1))
                return cached.Data;
            _schedules.Remove(key);
        }
        var id = _teamIds[name][team];
        var data = _formatter.CompactSchedule(await FetchJsonAsync(
            $"https://site.api.espn.com/apis/site/v2/sports/{sport}/teams/{id}/schedule", cancellationToken));
        lock (_schedules)
            _schedules[key] = (DateTimeOffset.UtcNow, data);
        return data;
    }

    private async Task UpdateLiveAsync(List<GameView> games, CancellationToken cancellationToken)
    {
        var active = games.Where(game => game.State == "in").Select(game => game.Teams[0]).ToHashSet();
        if (active.Count == 0)
        {
            _mlbLive.Clear();
            _lastPlays.Clear();
            return;
        }
        foreach (var team in _mlbLive.Keys.Where(team => !active.Contains(team)).ToArray())
            _mlbLive.Remove(team);
        var activeIds = _mlbLive.Values.Select(game => game.GamePk).ToHashSet();
        foreach (var id in _lastPlays.Keys.Where(id => !activeIds.Contains(id)).ToArray())
            _lastPlays.Remove(id);
        try
        {
            var data = await FetchJsonAsync("https://statsapi.mlb.com/api/v1/schedule?sportId=1&hydrate=linescore",
                cancellationToken);
            var current = _formatter.MlbLive(data).Where(item => active.Contains(item.Key)).ToArray();
            _mlbLive.Clear();
            foreach (var (team, live) in current)
                _mlbLive[team] = live;
            var ids = current.Select(item => item.Value.GamePk).ToHashSet();
            foreach (var id in _lastPlays.Keys.Where(id => !ids.Contains(id)).ToArray())
                _lastPlays.Remove(id);
            foreach (var id in ids)
            {
                try
                {
                    var play = await FetchJsonAsync($"https://statsapi.mlb.com/api/v1.1/game/{id}/feed/live" +
                        "?fields=liveData,plays,allPlays,result,description,about,isComplete", cancellationToken);
                    var text = _formatter.LastPlay(play);
                    if (text is null)
                        _lastPlays.Remove(id);
                    else
                        _lastPlays[id] = text;
                }
                catch (Exception ex) when (ex is HttpRequestException or JsonException or InvalidDataException or IOException)
                {
                    Console.Error.WriteLine($"Sports Scores: MLB last play update failed: {ex.Message}");
                }
            }
        }
        catch (Exception ex) when (ex is HttpRequestException or JsonException or InvalidDataException or IOException)
        {
            Console.Error.WriteLine($"Sports Scores: MLB live update failed: {ex.Message}");
        }

        for (var index = 0; index < games.Count; index++)
        {
            var game = games[index];
            if (game.State != "in" || !_mlbLive.TryGetValue(game.Teams[0], out var live))
                continue;
            games[index] = game with
            {
                Away = game.Away with { Score = live.AwayScore },
                Home = game.Home with { Score = live.HomeScore },
                Status = live.Status,
                Situation = live.Situation,
                AtBat = _formatter.Wrap(live.AtBat),
                Details = _formatter.Wrap(_lastPlays.GetValueOrDefault(live.GamePk)),
            };
        }
    }

    private async Task<JsonNode> FetchJsonAsync(string url, CancellationToken cancellationToken)
    {
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        timeout.CancelAfter(TimeSpan.FromSeconds(20));
        using var data = new MemoryStream();
        try
        {
            await BackendClient.FetchAsync(_client, url, data, timeout.Token);
        }
        catch (OperationCanceledException ex) when (!cancellationToken.IsCancellationRequested)
        {
            throw new HttpRequestException("Request timed out.", ex);
        }
        data.Position = 0;
        return await JsonNode.ParseAsync(data, cancellationToken: cancellationToken) ??
            throw new InvalidDataException("Empty API response.");
    }

    private object Preview(string name)
    {
        var data = name switch
        {
            "NFL" => """[{"away":{"abbreviation":"GB","logo":"https://a.espncdn.com/i/teamlogos/nfl/500/scoreboard/gb.png","score":"14"},"home":{"abbreviation":"CHI","logo":"https://a.espncdn.com/i/teamlogos/nfl/500/scoreboard/chi.png","score":"17"},"status":"5:12 - 3rd Quarter","situation":{"kind":"football","downDistance":"2nd & 7","spot":"GB 18","possession":"CHI","redZone":true},"details":["C.Williams pass short right to D.Moore for 12 yards"]}]""",
            "MLB" => """[{"away":{"abbreviation":"CHC","logo":"https://a.espncdn.com/i/teamlogos/mlb/500/scoreboard/chc.png","score":"4"},"home":{"abbreviation":"CWS","logo":"https://a.espncdn.com/i/teamlogos/mlb/500/scoreboard/chw.png","score":"3"},"status":"Bottom 7th","situation":{"kind":"baseball","bases":[true,false,true],"balls":2,"strikes":1,"outs":1},"atBat":"AB: Seiya Suzuki · P: Garrett Crochet","details":["Ian Happ doubles (24) on a line drive to left fielder Andrew Benintendi."]}]""",
            _ => """[{"name":"Sample Invitational","status":"Round 3","leaders":[{"name":"Alex Parker","score":"-12","thru":""},{"name":"Jordan Lee","score":"-10","thru":""},{"name":"Taylor Brooks","score":"-8","thru":""},{"name":"Sam Rivera","score":"-6","thru":""},{"name":"Casey Mitchell","score":"-4","thru":""},{"name":"Jamie Morgan","score":"-3","thru":""},{"name":"Riley Adams","score":"-2","thru":""},{"name":"Cameron Bell","score":"-1","thru":""},{"name":"Drew Ellis","score":"E","thru":""},{"name":"Avery Reed","score":"+1","thru":""}]}]""",
        };
        var result = JsonNode.Parse(data)!.AsArray();
        foreach (var game in result)
        {
            if (game?["atBat"] is JsonValue atBat)
                game["atBat"] = JsonSerializer.SerializeToNode(_formatter.Wrap(atBat.ToString()));
            if (game?["details"] is JsonArray details)
                game["details"] = JsonSerializer.SerializeToNode(details.SelectMany(detail =>
                    _formatter.Wrap(detail?.ToString())).ToArray());
        }
        return result;
    }
}
