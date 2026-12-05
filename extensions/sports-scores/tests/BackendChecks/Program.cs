using System.Net;

var handler = new FakeHandler();
using var client = new HttpClient(handler);

foreach (var url in new[]
{
    "https://site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard",
    "https://statsapi.mlb.com/api/v1/schedule?sportId=1",
    "https://a.espncdn.com/logo.png",
})
{
    using var output = new MemoryStream();
    await BackendClient.FetchAsync(client, url, output, CancellationToken.None);
    if (!output.ToArray().SequenceEqual(new byte[] { 0, 128, 255 }))
        throw new Exception("Response bytes were not copied intact.");
}

foreach (var url in new[]
{
    "http://site.api.espn.com/", "https://site.api.espn.com.example.com/",
    "https://site.api.espn.com:444/", "https://user@site.api.espn.com/", "not a URL",
})
{
    var before = handler.Requests;
    try
    {
        await BackendClient.FetchAsync(client, url, Stream.Null, CancellationToken.None);
        throw new Exception($"Invalid URL was accepted: {url}");
    }
    catch (ArgumentException)
    {
        if (handler.Requests != before)
            throw new Exception("Invalid URL was requested.");
    }
}

handler.Status = HttpStatusCode.Found;
try
{
    await BackendClient.FetchAsync(client, "https://site.api.espn.com/", Stream.Null, CancellationToken.None);
    throw new Exception("A redirect response was accepted.");
}
catch (HttpRequestException) { }

handler.Status = HttpStatusCode.ServiceUnavailable;
try
{
    await BackendClient.FetchAsync(client, "https://site.api.espn.com/", Stream.Null, CancellationToken.None);
    throw new Exception("An HTTP error was accepted.");
}
catch (HttpRequestException) { }

await new ScoreChecks().RunAsync();
Console.WriteLine("Sports backend checks passed");

sealed class FakeHandler : HttpMessageHandler
{
    public int Requests { get; private set; }
    public HttpStatusCode Status { get; set; } = HttpStatusCode.OK;

    protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
    {
        Requests++;
        return Task.FromResult(new HttpResponseMessage(Status)
        {
            Content = new ByteArrayContent([0, 128, 255]),
        });
    }
}
