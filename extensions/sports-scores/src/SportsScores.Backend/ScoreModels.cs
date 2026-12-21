using System.Text.Json.Serialization;

internal sealed record TeamView(string Abbreviation, string? Logo, string? Score);
internal sealed record SituationView(
    string Kind, string? DownDistance = null, string? Spot = null, string? Possession = null,
    bool RedZone = false, bool[]? Bases = null, int Balls = 0, int Strikes = 0, int Outs = 0);
internal sealed record GameView(
    string? Id, string? Date, string State, string[] Teams, TeamView Away, TeamView Home,
    string Status, SituationView? Situation = null, string[]? AtBat = null,
    string[]? Details = null, bool Next = false);
internal sealed record LeaderView(string Name, string Score, string Thru);
internal sealed record TournamentView(string Name, string Status, IReadOnlyList<LeaderView> Leaders)
{
    [JsonIgnore]
    public DateTimeOffset? EndDate { get; init; }
}
internal sealed record LeagueView(string League, object? Results, bool Error, bool Preview = false);
internal sealed record SportsCommand(string[] Teams, string[] Preview);
internal sealed record LiveGame(long GamePk, string AwayScore, string HomeScore, string Status,
    SituationView? Situation, string? AtBat);
