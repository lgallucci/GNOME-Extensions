using System.Net;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;

sealed class ScoreChecks
{
    public async Task RunAsync()
    {
        var now = DateTimeOffset.UtcNow;
        var formatter = new ScoreFormatter(new FixedClock(now));
        var live = Scoreboard(now, "in");
        var games = formatter.TeamScores(live, ["Chicago Bears"]);
        Assert(games.Count == 1 && games[0].Away.Score == "14" &&
            games[0].Situation?.Possession == "CHI" && games[0].Situation?.RedZone == true &&
            games[0].Details?.Length > 1, "Live NFL formatting changed.");
        Assert(formatter.TeamScores(live, ["Other team"]).Count == 0, "Unselected games must not be shown.");
        Assert(formatter.TeamScores(Scoreboard(now.AddDays(22), "pre"), ["Chicago Bears"]).Count == 0,
            "Games beyond three weeks must not be shown.");
        Assert(formatter.TeamScores(Scoreboard(now.AddDays(-3), "post"), ["Chicago Bears"]).Count == 0,
            "Old finals must not be shown.");
        Assert(formatter.TeamScores(Scoreboard(now, "pre"), ["Chicago Bears"])[0].Away.Score is null,
            "Upcoming games must not have a score.");
        try
        {
            formatter.TeamScores(JsonNode.Parse("{}"), ["Chicago Bears"]);
            throw new Exception("Invalid scoreboard was accepted.");
        }
        catch (InvalidDataException) { }

        var schedule = JsonNode.Parse(JsonSerializer.Serialize(new
        {
            events = new[]
            {
                Scheduled("old", now.AddDays(-1), "post"),
                Scheduled("next", now.AddDays(4), "pre"),
            },
        }));
        var extra = formatter.ScheduleExtras(schedule, "Chicago Bears", []);
        Assert(extra.Previous?.Id == "old" && extra.Previous.Away.Score == "14" &&
            extra.Previous.Home.Score == "17" && extra.Next?.Id == "next" && extra.Next.Next,
            "Schedule must format previous and next games.");
        schedule!["events"]![0]!["unused"] = new string('x', 1000);
        var compact = formatter.CompactSchedule(schedule);
        var compactExtra = formatter.ScheduleExtras(compact, "Chicago Bears", []);
        Assert(compact["events"]![0]!["unused"] is null &&
            compactExtra.Previous?.Id == extra.Previous?.Id && compactExtra.Next?.Id == extra.Next?.Id &&
            compactExtra.Previous?.Away.Score == extra.Previous?.Away.Score,
            "The backend cache must discard unused schedule data without changing displayed games.");
        var scoreboardFinal = formatter.TeamScores(Scoreboard(now.AddDays(-1), "post"), ["Chicago Bears"]);
        Assert(formatter.ScheduleExtras(schedule, "Chicago Bears", scoreboardFinal).Previous is null,
            "A scoreboard final must take precedence over a schedule final.");

        var golf = JsonNode.Parse("""
            {"events":[{"name":"Tournament","competitions":[{"status":{"type":{"state":"in","shortDetail":"Round 1"}},
              "competitors":[{"athlete":{"displayName":"Player"},"score":"-2",
              "linescores":[{"linescores":[1,2,3]}]}]}]}]}
            """);
        var tournaments = formatter.GolfScores(golf);
        Assert(tournaments.Count == 1 && tournaments[0].Leaders[0].Thru == "Thru 3" &&
            tournaments[0].Leaders[0].Score == "-2", "Golf leaderboard formatting changed.");
        var competitors = golf!["events"]![0]!["competitions"]![0]!["competitors"]!.AsArray();
        for (var i = 2; i <= 12; i++)
            competitors.Add(JsonSerializer.SerializeToNode(new
            {
                athlete = new { displayName = $"Player {i}" },
                score = $"+{i}",
            }));
        var leaders = formatter.GolfScores(golf)[0].Leaders;
        Assert(leaders.Count == 10 && leaders[0].Name == "Player" && leaders[9].Name == "Player 10" &&
            leaders[9].Score == "+10", "Golf must show the first ten leaderboard entries in order.");
        var upcomingGolf = JsonNode.Parse("""
            {"events":[{"name":"Upcoming","competitions":[{"status":{"type":{"state":"pre"}}}]}]}
            """);
        Assert(formatter.GolfScores(upcomingGolf).Count == 0, "Upcoming golf events must stay hidden.");
        var oldGolf = JsonNode.Parse(JsonSerializer.Serialize(new
        {
            events = new[]
            {
                new
                {
                    name = "Old Tournament",
                    endDate = now.AddDays(-2).AddTicks(-1),
                    competitions = new[]
                    {
                        new
                        {
                            status = new { type = new { state = "post", shortDetail = "Final" } },
                            competitors = new[] { new { athlete = new { displayName = "Player" }, score = "-2" } },
                        },
                    },
                },
            },
        }));
        Assert(formatter.GolfScores(oldGolf).Count == 0,
            "Completed golf events must disappear after two days.");
        var recentGolf = JsonNode.Parse(JsonSerializer.Serialize(new
        {
            events = new[]
            {
                new
                {
                    name = "Recent Tournament",
                    endDate = now.AddDays(-2),
                    competitions = new[]
                    {
                        new
                        {
                            status = new { type = new { state = "post", shortDetail = "Final" } },
                            competitors = new[] { new { athlete = new { displayName = "Player" }, score = "-2" } },
                        },
                    },
                },
            },
        }));
        Assert(formatter.GolfScores(recentGolf).Count == 1,
            "Completed golf events must remain visible for two days after they end.");

        var mlb = JsonNode.Parse("""
            {"dates":[{"games":[{"gamePk":77,"status":{"abstractGameState":"Live"},
              "teams":{"away":{"team":{"name":"Chicago Cubs"},"score":2},"home":{"team":{"name":"Other"},"score":0}},
              "linescore":{"inningState":"Bottom","currentInningOrdinal":"7th","outs":2,"balls":1,"strikes":2,
                "offense":{"second":{},"batter":{"fullName":"A Batter"}},
                "defense":{"pitcher":{"fullName":"A Pitcher"}}}}]}]}
            """);
        var liveMlb = formatter.MlbLive(mlb)["Chicago Cubs"];
        Assert(liveMlb.Status == "Bottom 7th" && liveMlb.AwayScore == "2" &&
            liveMlb.Situation!.Bases!.SequenceEqual(new[] { false, true, false }) &&
            liveMlb.AtBat == "AB: A Batter · P: A Pitcher", "MLB live formatting changed.");
        var plays = JsonNode.Parse("""
            {"liveData":{"plays":{"allPlays":[{"about":{"isComplete":true},"result":{"description":"First"}},
              {"about":{"isComplete":true},"result":{"description":"Last"}},
              {"about":{"isComplete":false},"result":{"description":"In progress"}}]}}}
            """);
        Assert(formatter.LastPlay(plays) == "Last", "The latest completed play must be used.");

        var handler = new SportsHandler(now);
        using var client = new HttpClient(handler);
        var controller = new SportsController(client, new SportsCommand(["Chicago Bears"], []), formatter);
        using var captured = new StringWriter();
        var oldOutput = Console.Out;
        try
        {
            Console.SetOut(captured);
            await controller.RefreshAsync(true, CancellationToken.None);
            var first = ReadViews(captured);
            var nfl = first.Single(view => view!["league"]!.ToString() == "NFL")!;
            Assert(nfl["results"]!.AsArray().Count == 2 &&
                nfl["results"]![1]!["next"]!.GetValue<bool>(),
                "The controller must combine scoreboard and formatted schedule.");
            Assert(handler.ScheduleRequests == 1, "Expected a schedule fetch.");
            captured.GetStringBuilder().Clear();
            await controller.RefreshAsync(true, CancellationToken.None);
            Assert(handler.ScheduleRequests == 1, "A fresh schedule must be cached in the backend.");
            handler.FailBoard = true;
            captured.GetStringBuilder().Clear();
            await controller.RefreshAsync(true, CancellationToken.None);
            nfl = ReadViews(captured).Single(view => view!["league"]!.ToString() == "NFL")!;
            Assert(nfl["error"]!.GetValue<bool>() && nfl["results"]!.AsArray().Count == 2,
                "A failed scoreboard must retain the previous display view.");
        }
        finally { Console.SetOut(oldOutput); }

        var retryHandler = new SportsHandler(now) { FailBoard = true, FailPga = true };
        using var retryClient = new HttpClient(retryHandler);
        var retryController = new SportsController(retryClient, new SportsCommand(["Chicago Bears"], []), formatter);
        using var retryOutput = new StringWriter();
        try
        {
            Console.SetOut(retryOutput);
            await retryController.RefreshAsync(true, CancellationToken.None);
            Assert(ReadViews(retryOutput).Count(view => view!["error"]!.GetValue<bool>()) == 2,
                "Initially unavailable NFL and PGA scoreboards must report errors.");
            retryHandler.FailBoard = false;
            retryHandler.FailPga = false;
            retryHandler.FailSchedule = true;
            retryOutput.GetStringBuilder().Clear();
            await retryController.RefreshAsync(false, CancellationToken.None);
            var retried = ReadViews(retryOutput);
            Assert(retried.Length == 2 && !retried.Single(view => view!["league"]!.ToString() == "PGA")!["error"]!.GetValue<bool>() &&
                retried.Single(view => view!["league"]!.ToString() == "NFL")!["error"]!.GetValue<bool>(),
                "Failed leagues must retry, and a failed schedule must remain marked for retry.");
            retryHandler.FailSchedule = false;
            retryOutput.GetStringBuilder().Clear();
            await retryController.RefreshAsync(false, CancellationToken.None);
            retried = ReadViews(retryOutput);
            Assert(retried.Length == 1 && retried[0]!["league"]!.ToString() == "NFL" &&
                !retried[0]!["error"]!.GetValue<bool>() && retried[0]!["results"]!.AsArray().Count == 2,
                "Only the failed schedule's league must retry and recover.");
            retryOutput.GetStringBuilder().Clear();
            await retryController.RefreshAsync(false, CancellationToken.None);
            Assert(ReadViews(retryOutput).Length == 0, "Recovered leagues must resume their normal refresh schedule.");
        }
        finally { Console.SetOut(oldOutput); }

        var pgaClock = new MutableClock(now);
        var pgaHandler = new PgaHandler(now);
        using var pgaClient = new HttpClient(pgaHandler);
        var pgaController = new SportsController(pgaClient, new SportsCommand([], []),
            new ScoreFormatter(pgaClock));
        using var pgaOutput = new StringWriter();
        try
        {
            Console.SetOut(pgaOutput);
            await pgaController.RefreshAsync(true, CancellationToken.None);
            pgaClock.Now = now.AddDays(2).AddTicks(1);
            pgaHandler.Fail = true;
            pgaOutput.GetStringBuilder().Clear();
            await pgaController.RefreshAsync(true, CancellationToken.None);
            var pga = ReadViews(pgaOutput).Single(view => view!["league"]!.ToString() == "PGA")!;
            Assert(pga["error"]!.GetValue<bool>() && pga["results"]!.AsArray().Count == 0,
                "An expired PGA leaderboard must not remain visible after a failed update.");
        }
        finally { Console.SetOut(oldOutput); }

        var mlbHandler = new MlbHandler(now, mlb!.ToJsonString(), plays!.ToJsonString());
        using var mlbClient = new HttpClient(mlbHandler);
        var mlbController = new SportsController(mlbClient, new SportsCommand(["Chicago Cubs"], ["PGA"]), formatter);
        using var mlbOutput = new StringWriter();
        try
        {
            Console.SetOut(mlbOutput);
            await mlbController.RefreshAsync(true, CancellationToken.None);
            var result = ReadViews(mlbOutput).Single(view => view!["league"]!.ToString() == "MLB")!["results"]![0]!;
            Assert(result["status"]!.ToString() == "Bottom 7th" &&
                result["away"]!["score"]!.ToString() == "2" &&
                result["situation"]!["bases"]![1]!.GetValue<bool>() &&
                result["atBat"]!.AsArray().Count > 0 && result["details"]![0]!.ToString() == "Last",
                "The controller must combine scoreboard, live MLB data, and the last play.");
            mlbHandler.FailLive = true;
            mlbOutput.GetStringBuilder().Clear();
            await mlbController.RefreshAsync(false, CancellationToken.None);
            result = ReadViews(mlbOutput).Single(view => view!["league"]!.ToString() == "MLB")!["results"]![0]!;
            Assert(result["status"]!.ToString() == "Bottom 7th" && result["details"]![0]!.ToString() == "Last",
                "An MLB live update failure must retain the current game's last live data.");
        }
        finally { Console.SetOut(oldOutput); }
    }

    private JsonNode[] ReadViews(StringWriter output) => output.ToString().Split('\n', StringSplitOptions.RemoveEmptyEntries)
        .Select(line => JsonNode.Parse(line)!).ToArray();

    private JsonNode Scoreboard(DateTimeOffset date, string state) => JsonNode.Parse(JsonSerializer.Serialize(new
    {
        events = new[] { new
        {
            id = "board", date, competitions = new[]
            {
                new
                {
                    status = new { type = new { state, shortDetail = "Q2" } },
                    situation = new { shortDownDistanceText = "2nd & 7", possessionText = "GB 18",
                        possession = "3", isRedZone = true, lastPlay = new { text = "A long football play description that should wrap at the correct width" } },
                    competitors = new[]
                    {
                        new { homeAway = "away", team = new { id = "9", displayName = "Green Bay Packers", abbreviation = "GB", logo = "https://a.espncdn.com/gb.png" }, score = "14" },
                        new { homeAway = "home", team = new { id = "3", displayName = "Chicago Bears", abbreviation = "CHI", logo = "https://a.espncdn.com/chi.png" }, score = "17" },
                    },
                },
            },
        } },
    }))!;

    private object Scheduled(string id, DateTimeOffset date, string state) => new
    {
        id, date, shortName = "GB @ CHI",
        competitions = new[] { new
        {
            status = new { type = new { state, shortDetail = state == "post" ? "Final" : "TBD" } },
            competitors = new[]
            {
                new { homeAway = "away", team = new { logos = new[] { new { href = "https://a.espncdn.com/gb.png" } } }, score = new { displayValue = "14" } },
                new { homeAway = "home", team = new { logos = new[] { new { href = "https://a.espncdn.com/chi.png" } } }, score = new { displayValue = "17" } },
            },
        } },
    };

    private void Assert(bool condition, string message)
    {
        if (!condition)
            throw new Exception(message);
    }

    private sealed class FixedClock(DateTimeOffset now) : TimeProvider
    {
        public override DateTimeOffset GetUtcNow() => now;
    }

    private sealed class MutableClock(DateTimeOffset now) : TimeProvider
    {
        public DateTimeOffset Now { get; set; } = now;
        public override DateTimeOffset GetUtcNow() => Now;
    }

    private sealed class PgaHandler(DateTimeOffset now) : HttpMessageHandler
    {
        public bool Fail { get; set; }

        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            if (Fail)
                return Task.FromResult(new HttpResponseMessage(HttpStatusCode.ServiceUnavailable));
            var json = JsonSerializer.Serialize(new
            {
                events = new[]
                {
                    new
                    {
                        name = "Tournament",
                        endDate = now,
                        competitions = new[]
                        {
                            new
                            {
                                status = new { type = new { state = "post", shortDetail = "Final" } },
                                competitors = new[]
                                {
                                    new { athlete = new { displayName = "Player" }, score = "-2" },
                                },
                            },
                        },
                    },
                },
            });
            return Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = new StringContent(json, Encoding.UTF8, "application/json"),
            });
        }
    }

    private sealed class SportsHandler(DateTimeOffset now) : HttpMessageHandler
    {
        public int ScheduleRequests { get; private set; }
        public bool FailBoard { get; set; }
        public bool FailPga { get; set; }
        public bool FailSchedule { get; set; }

        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            var path = request.RequestUri!.AbsolutePath;
            if (path.Contains("/football/nfl/scoreboard") && FailBoard)
                return Task.FromResult(new HttpResponseMessage(HttpStatusCode.ServiceUnavailable));
            if (path.Contains("/golf/pga/scoreboard") && FailPga)
                return Task.FromResult(new HttpResponseMessage(HttpStatusCode.ServiceUnavailable));
            string json;
            if (path.EndsWith("/schedule"))
            {
                ScheduleRequests++;
                if (FailSchedule)
                    return Task.FromResult(new HttpResponseMessage(HttpStatusCode.ServiceUnavailable));
                var test = new ScoreChecks();
                json = JsonSerializer.Serialize(new { events = new[] { test.Scheduled("next", now.AddDays(4), "pre") } });
            }
            else if (path.Contains("/football/nfl/scoreboard"))
                json = new ScoreChecks().Scoreboard(now, "post").ToJsonString();
            else
                json = """{"events":[]}""";
            return Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = new StringContent(json, Encoding.UTF8, "application/json"),
            });
        }
    }

    private sealed class MlbHandler(DateTimeOffset now, string live, string plays) : HttpMessageHandler
    {
        public bool FailLive { get; set; }

        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            var uri = request.RequestUri!;
            if (uri.Host == "statsapi.mlb.com" && FailLive)
                return Task.FromResult(new HttpResponseMessage(HttpStatusCode.ServiceUnavailable));
            var json = uri.Host == "statsapi.mlb.com"
                ? uri.AbsolutePath.EndsWith("/schedule") ? live : plays
                : JsonSerializer.Serialize(new
                {
                    events = new[] { new
                    {
                        id = "mlb", date = now, competitions = new[] { new
                        {
                            status = new { type = new { state = "in", shortDetail = "Live" } },
                            competitors = new[]
                            {
                                new { homeAway = "away", team = new { displayName = "Chicago Cubs", abbreviation = "CHC" }, score = "1" },
                                new { homeAway = "home", team = new { displayName = "Other", abbreviation = "OTH" }, score = "0" },
                            },
                        } },
                    } },
                });
            return Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = new StringContent(json, Encoding.UTF8, "application/json"),
            });
        }
    }
}
