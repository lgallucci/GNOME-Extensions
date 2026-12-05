using System.Net;
using System.Text.Json;

if (args.Length is not (1 or 2) || args.Length == 2 && args[0] != "serve")
{
    Console.Error.WriteLine("Sports Scores: Expected a logo URL or serve command.");
    return 1;
}

try
{
    using var handler = new HttpClientHandler
    {
        AllowAutoRedirect = false,
        AutomaticDecompression = DecompressionMethods.All,
    };
    using var client = new HttpClient(handler);
    if (args.Length == 2)
    {
        var command = JsonSerializer.Deserialize<SportsCommand>(args[1], new JsonSerializerOptions(JsonSerializerDefaults.Web))
            ?? throw new ArgumentException("Missing sports settings.");
        await new SportsController(client, command).RunAsync(CancellationToken.None);
    }
    else
    {
        await using var output = Console.OpenStandardOutput();
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(20));
        await BackendClient.FetchAsync(client, args[0], output, timeout.Token);
    }
    return 0;
}
catch (Exception ex) when (ex is HttpRequestException or OperationCanceledException or IOException or ArgumentException or JsonException)
{
    Console.Error.WriteLine($"Sports Scores: {ex.Message}");
    return 1;
}
