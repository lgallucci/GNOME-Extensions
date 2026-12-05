using System.Text.Json;

var jsonOptions = new JsonSerializerOptions(JsonSerializerDefaults.Web);

try
{
    var settings = await new WeatherSettingsStore().LoadAsync();
    using var httpClient = new HttpClient { Timeout = TimeSpan.FromSeconds(20) };
    var weatherService = new WeatherService(new OpenMeteoClient(httpClient));
    var weather = await weatherService.GetCurrentWeatherAsync(settings);
    var input = Console.IsInputRedirected ? await Console.In.ReadToEndAsync() : "";
    var state = string.IsNullOrWhiteSpace(input) ? null : JsonSerializer.Deserialize<AlertState>(input, jsonOptions);
    var view = new WeatherPresentation().Create(weather, state, DateTimeOffset.Now);
    Console.WriteLine(JsonSerializer.Serialize(view, jsonOptions));
    return 0;
}
catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException or IOException or
                           UnauthorizedAccessException or JsonException or InvalidDataException)
{
    Console.Error.WriteLine($"Desktop Weather: {ex.Message}");
    return 1;
}
