using System.Net;

if (args.Length != 1)
{
    Console.Error.WriteLine("Sports Scores: Expected one API or logo URL.");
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
    await using var output = Console.OpenStandardOutput();
    using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(20));
    await BackendClient.FetchAsync(client, args[0], output, timeout.Token);
    return 0;
}
catch (Exception ex) when (ex is HttpRequestException or OperationCanceledException or IOException or ArgumentException)
{
    Console.Error.WriteLine($"Sports Scores: {ex.Message}");
    return 1;
}
