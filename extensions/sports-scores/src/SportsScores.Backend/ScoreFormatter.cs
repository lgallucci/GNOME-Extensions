using System.Globalization;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

internal sealed class ScoreFormatter
{
    private readonly TimeProvider _clock;

    public ScoreFormatter(TimeProvider? clock = null) => _clock = clock ?? TimeProvider.System;

    private static JsonNode? Get(JsonNode? node, params string[] path)
    {
        foreach (var key in path)
            node = node is JsonObject obj ? obj[key] : null;
        return node;
    }

    private static string? Text(JsonNode? node) =>
        node is JsonValue ? node.ToString() : null;

    private static string? Text(JsonNode? node, params string[] path) => Text(Get(node, path));

    private static JsonArray? Array(JsonNode? node, params string[] path) =>
        (path.Length == 0 ? node : Get(node, path)) as JsonArray;

    private static JsonNode? First(JsonNode? node, params string[] path) =>
        Array(node, path)?.FirstOrDefault();

    private static int Int(JsonNode? node, params string[] path) =>
        int.TryParse(Text(node, path), out var value) ? value : 0;

    private static bool Bool(JsonNode? node, params string[] path) =>
        bool.TryParse(Text(node, path), out var value) && value;

    private static JsonNode? Type(JsonNode? evt, JsonNode? competition) =>
        Get(competition, "status", "type") ?? Get(evt, "status", "type");

    private static string State(JsonNode? evt, JsonNode? competition) =>
        Text(Type(evt, competition), "state") ?? throw new InvalidDataException("Event has no valid status.");

    private static string Status(JsonNode? evt, JsonNode? competition)
    {
        var type = Type(evt, competition);
        var state = State(evt, competition);
        var detail = Text(type, "shortDetail");
        if (state == "pre" && DateTimeOffset.TryParse(Text(evt, "date"), out var date))
            return date.ToLocalTime().ToString(detail == "TBD" ? "MMM d" : "MMM d, h:mm tt",
                CultureInfo.CurrentCulture);
        return new[] { detail, Text(type, "detail"), Text(type, "description"), state }
            .First(value => !string.IsNullOrEmpty(value))!;
    }

    private DateTimeOffset Date(string? value, string error)
    {
        if (string.IsNullOrWhiteSpace(value) || !DateTimeOffset.TryParse(value, out var date))
            throw new InvalidDataException(error);
        return date;
    }

    public bool RecentFinal(string? date)
    {
        var time = Date(date, "Finished game has an invalid date.").ToLocalTime().Date;
        var today = _clock.GetLocalNow().Date;
        return time >= today.AddDays(-1) && time < today.AddDays(1);
    }

    public bool RecentTournament(DateTimeOffset endDate) =>
        _clock.GetUtcNow() - endDate <= TimeSpan.FromDays(2);

    private bool WithinWindow(string? date) =>
        Date(date, "Upcoming game has an invalid date.") - _clock.GetUtcNow() <= TimeSpan.FromDays(21);

    public List<GameView> TeamScores(JsonNode? data, IReadOnlyCollection<string> teams)
    {
        var events = Array(data, "events") ?? throw new InvalidDataException("Scoreboard response has no events list.");
        var results = new List<GameView>();
        foreach (var evt in events)
        {
            var competition = First(evt, "competitions") ??
                throw new InvalidDataException("Event has no competitors.");
            var competitors = Array(competition, "competitors") ??
                throw new InvalidDataException("Event has no competitors.");
            if (!competitors.Any(item => teams.Contains(Text(item, "team", "displayName") ?? "")))
                continue;
            var state = State(evt, competition);
            var date = Text(evt, "date");
            if (state == "post" && !RecentFinal(date) || state == "pre" && !WithinWindow(date))
                continue;
            var away = competitors.FirstOrDefault(item => Text(item, "homeAway") == "away");
            var home = competitors.FirstOrDefault(item => Text(item, "homeAway") == "home");
            var awayName = Text(away, "team", "abbreviation");
            var homeName = Text(home, "team", "abbreviation");
            if (string.IsNullOrEmpty(awayName) || string.IsNullOrEmpty(homeName))
                throw new InvalidDataException("Game has invalid teams.");
            TeamView Team(JsonNode? item, string abbreviation) => new(abbreviation, Text(item, "team", "logo"),
                state == "pre" ? null : Text(item, "score") ?? "-");
            var situation = Get(competition, "situation");
            SituationView? situationView = null;
            string[]? details = null;
            if (state == "in" && situation is not null)
            {
                var possession = Text(situation, "possession");
                var owner = competitors.FirstOrDefault(item => possession is not null &&
                    (Text(item, "team", "id") ?? Text(item, "id")) == possession);
                var down = Text(situation, "shortDownDistanceText") ?? Text(situation, "downDistanceText") ?? "";
                if (down.Length > 0 || owner is not null)
                {
                    situationView = new SituationView("football", down, Text(situation, "possessionText") ?? "",
                        Text(owner, "team", "abbreviation"), Bool(situation, "isRedZone"));
                    details = Wrap(Text(situation, "lastPlay", "text"));
                }
            }
            results.Add(new GameView(Text(evt, "id"), date, state,
                [Text(away, "team", "displayName") ?? "", Text(home, "team", "displayName") ?? ""],
                Team(away, awayName), Team(home, homeName), Status(evt, competition), situationView, null, details));
        }
        return results;
    }

    public List<TournamentView> GolfScores(JsonNode? data)
    {
        var events = Array(data, "events") ?? throw new InvalidDataException("Scoreboard response has no events list.");
        var result = new List<TournamentView>();
        foreach (var evt in events)
        {
            var competition = First(evt, "competitions") ??
                throw new InvalidDataException("Tournament has invalid leaderboard.");
            var name = Text(evt, "name");
            if (string.IsNullOrEmpty(name))
                throw new InvalidDataException("Tournament has invalid leaderboard.");
            var state = State(evt, competition);
            if (state == "pre")
                continue;
            var endDate = state == "post"
                ? Date(Text(evt, "endDate"), "Finished tournament has an invalid end date.")
                : (DateTimeOffset?)null;
            if (endDate is not null && !RecentTournament(endDate.Value))
                continue;
            var competitors = Array(competition, "competitors") ??
                throw new InvalidDataException("Tournament has invalid leaderboard.");
            var leaders = new List<LeaderView>();
            foreach (var player in competitors.Take(10))
            {
                var playerName = Text(player, "athlete", "displayName");
                if (string.IsNullOrEmpty(playerName))
                    throw new InvalidDataException("Leaderboard has an invalid player.");
                var thru = "";
                foreach (var round in (Array(player, "linescores") ?? new JsonArray()).Reverse())
                {
                    var holes = Array(round, "linescores")?.Count ?? 0;
                    if (holes == 0)
                        continue;
                    thru = $"Thru {(holes >= 18 ? "F" : holes.ToString(CultureInfo.InvariantCulture))}";
                    break;
                }
                leaders.Add(new LeaderView(playerName, Text(player, "score") ?? "-", thru));
            }
            if (leaders.Any(leader => leader.Score is not ("" or "-" or "--")))
                result.Add(new TournamentView(name, Status(evt, competition), leaders) { EndDate = endDate });
        }
        return result;
    }

    public (GameView? Previous, GameView? Next) ScheduleExtras(JsonNode? data, string team, List<GameView> games)
    {
        var events = Array(data, "events") ?? throw new InvalidDataException("Schedule response has no events list.");
        var mine = games.Where(game => game.Teams.Contains(team)).ToArray();
        var skip = mine.Where(game => game.State != "pre").Select(game => game.Id).ToHashSet();
        var ordered = events.Where(evt => !skip.Contains(Text(evt, "id")))
            .OrderBy(evt => DateTimeOffset.TryParse(Text(evt, "date"), out var time) ? time : DateTimeOffset.MinValue)
            .ToArray();
        var previous = mine.Any(game => game.State == "post") ? null :
            ordered.LastOrDefault(evt => Text(First(evt, "competitions"), "status", "type", "state") == "post" &&
                RecentFinal(Text(evt, "date")));
        var next = ordered.FirstOrDefault(evt => Text(First(evt, "competitions"), "status", "type", "state") == "pre");
        return (previous is null ? null : ScheduledGame(previous, false),
            next is null || !WithinWindow(Text(next, "date")) ? null : ScheduledGame(next, true));
    }

    public JsonNode CompactSchedule(JsonNode data)
    {
        var events = Array(data, "events") ?? throw new InvalidDataException("Schedule response has no events list.");
        var compact = new JsonArray();
        foreach (var evt in events)
        {
            var competition = First(evt, "competitions");
            var competitors = Array(competition, "competitors");
            var compactCompetitors = new JsonArray();
            if (competitors is not null)
            {
                foreach (var competitor in competitors)
                {
                    compactCompetitors.Add(new JsonObject
                    {
                        ["homeAway"] = Get(competitor, "homeAway")?.DeepClone(),
                        ["score"] = Get(competitor, "score")?.DeepClone(),
                        ["team"] = new JsonObject
                        {
                            ["logos"] = Array(competitor, "team", "logos")?.DeepClone(),
                        },
                    });
                }
            }
            compact.Add(new JsonObject
            {
                ["id"] = Get(evt, "id")?.DeepClone(),
                ["date"] = Get(evt, "date")?.DeepClone(),
                ["shortName"] = Get(evt, "shortName")?.DeepClone(),
                ["status"] = Get(evt, "status")?.DeepClone(),
                ["competitions"] = competition is null ? null : new JsonArray(new JsonObject
                {
                    ["status"] = Get(competition, "status")?.DeepClone(),
                    ["competitors"] = competitors is null ? null : compactCompetitors,
                }),
            });
        }
        return new JsonObject { ["events"] = compact };
    }

    private GameView ScheduledGame(JsonNode evt, bool next)
    {
        var competition = First(evt, "competitions") ??
            throw new InvalidDataException("Scheduled game has invalid teams.");
        var competitors = Array(competition, "competitors") ??
            throw new InvalidDataException("Scheduled game has invalid teams.");
        var away = competitors.FirstOrDefault(item => Text(item, "homeAway") == "away");
        var home = competitors.FirstOrDefault(item => Text(item, "homeAway") == "home");
        var names = Regex.Split(Text(evt, "shortName") ?? "", @"\s+(?:@|VS)\s+", RegexOptions.IgnoreCase);
        if (away is null || home is null || names.Length < 2 || names[0].Length == 0 || names[1].Length == 0)
            throw new InvalidDataException("Scheduled game has invalid teams.");
        TeamView Team(JsonNode item, string abbreviation) => new(abbreviation,
            Text(First(item, "team", "logos"), "href"),
            next ? null : Text(item, "score", "displayValue") ?? Text(item, "score", "value") ?? "-");
        var status = next ? Status(evt, competition) :
            $"{Text(competition, "status", "type", "shortDetail") ?? "Final"} · " +
            Date(Text(evt, "date"), "Finished game has an invalid date.").ToLocalTime()
                .ToString("MMM d", CultureInfo.CurrentCulture);
        return new GameView(Text(evt, "id"), Text(evt, "date"), next ? "pre" : "post", [],
            Team(away, names[0]), Team(home, names[1]), status, Next: next);
    }

    public Dictionary<string, LiveGame> MlbLive(JsonNode? data)
    {
        var dates = Array(data, "dates") ?? throw new InvalidDataException("Schedule response has no dates list.");
        var live = new Dictionary<string, LiveGame>();
        foreach (var date in dates)
        foreach (var game in Array(date, "games") ?? new JsonArray())
        {
            var line = Get(game, "linescore");
            var away = Get(game, "teams", "away");
            var home = Get(game, "teams", "home");
            var name = Text(away, "team", "name");
            if (Text(game, "status", "abstractGameState") != "Live" ||
                Text(game, "status", "statusCode") == "O" || line is null || name is null || home is null)
                continue;
            var inning = Text(line, "inningState");
            SituationView? situation = null;
            string? atBat = null;
            if (inning is "Top" or "Bottom")
            {
                situation = new SituationView("baseball", Bases:
                    new[] { "first", "second", "third" }.Select(baseName => Get(line, "offense", baseName) is not null).ToArray(),
                    Balls: Int(line, "balls"), Strikes: Int(line, "strikes"), Outs: Int(line, "outs"));
                var batter = Text(line, "offense", "batter", "fullName");
                var pitcher = Text(line, "defense", "pitcher", "fullName");
                if (!string.IsNullOrEmpty(batter) && !string.IsNullOrEmpty(pitcher))
                    atBat = $"AB: {batter} · P: {pitcher}";
            }
            if (!long.TryParse(Text(game, "gamePk"), out var gamePk))
                throw new InvalidDataException("Live game has no valid game ID.");
            live[name] = new LiveGame(gamePk, Text(away, "score") ?? "0", Text(home, "score") ?? "0",
                $"{inning} {Text(line, "currentInningOrdinal")}", situation, atBat);
        }
        return live;
    }

    public string? LastPlay(JsonNode? data)
    {
        var plays = Array(data, "liveData", "plays", "allPlays") ??
            throw new InvalidDataException("Game feed has no plays list.");
        return plays.Reverse().Where(play => Bool(play, "about", "isComplete"))
            .Select(play => Text(play, "result", "description")).FirstOrDefault(text => !string.IsNullOrEmpty(text));
    }

    public string[] Wrap(string? text)
    {
        var lines = new List<string>();
        var line = "";
        foreach (var word in (text ?? "").Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries))
        {
            if (line.Length > 0 && line.Length + 1 + word.Length > 38)
            {
                lines.Add(line);
                line = word;
            }
            else
                line = line.Length == 0 ? word : $"{line} {word}";
        }
        if (line.Length > 0)
            lines.Add(line);
        return lines.ToArray();
    }
}
