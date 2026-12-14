using System.Net;
using System.Text;
using System.Text.Json;

await CheckForecastAsync(
    "Asia/Kolkata",
    new DateTimeOffset(2026, 1, 1, 18, 45, 0, TimeSpan.Zero),
    new DateTimeOffset(2026, 1, 1, 17, 30, 0, TimeSpan.Zero),
    ["11:00", "12:00", "01:00", "02:00", "03:00", "04:00"]);
await CheckForecastAsync(
    "America/Chicago",
    new DateTimeOffset(2026, 11, 1, 7, 30, 0, TimeSpan.Zero),
    new DateTimeOffset(2026, 11, 1, 6, 0, 0, TimeSpan.Zero),
    ["01:00", "01:00", "02:00", "03:00", "04:00", "05:00"]);
await CheckForecastAsync(
    "UTC",
    new DateTimeOffset(2026, 1, 1, 5, 30, 0, TimeSpan.Zero),
    new DateTimeOffset(2026, 1, 1, 4, 30, 0, TimeSpan.Zero),
    ["04:30", "05:30", "06:30", "07:30", "08:30", "09:30"]);
await CheckForecastAsync(
    "UTC",
    new DateTimeOffset(2026, 1, 1, 6, 0, 0, TimeSpan.Zero),
    new DateTimeOffset(2026, 1, 1, 5, 0, 0, TimeSpan.Zero),
    ["05:00", "06:00", "07:00", "08:00", "09:00", "10:00"]);
await CheckIncompleteForecastAsync();
await CheckIncompleteDailyForecastAsync();
await CheckIncompleteSnowfallAsync();
await CheckIncompleteWindAsync();
await CheckIncompleteCurrentWindDirectionAsync();
await CheckIncompleteSunriseSunsetAsync();
await CheckIncompletePrecipitationAsync();
await CheckCurrentPrecipitationAsync();
CheckForecastDescriptions();
Console.WriteLine("Forecast checks passed");

static async Task CheckForecastAsync(
    string timezone, DateTimeOffset now, DateTimeOffset firstHour, string[] expectedTimes)
{
    var handler = new ForecastHandler(CreateResponse(timezone, firstHour, now: now));
    using var http = new HttpClient(handler);
    var service = new WeatherService(new OpenMeteoClient(http, new FixedClock(now)));
    var result = await service.GetCurrentWeatherAsync(new WeatherSettings(" Test City ", "fahrenheit"));
    Assert(result.Location == "Test City, Country", "Location formatting changed");
    Assert(result.TemperatureUnit == "F" && result.WindUnit == "mph", "Units changed");
    Assert(result.IsDay, "Current day/night status was not mapped");
    Assert(result.WindDirection == 225, "Current wind direction was not mapped");
    Assert(result.WeatherCode == 61 && result.Conditions == "Slight rain",
        "Current weather description was not mapped");
    var presentation = new WeatherPresentation();
    var view = presentation.Create(result, null, now);
    Assert(view.Temperature == "10°F" && view.FeelsLike.Value == "9°" &&
        view.Humidity.Value == "50%" && view.Wind.Caption == "WIND TO NE" &&
        view.Wind.Value == "5 mph" && view.Icon == "weather-showers" &&
        view.CurrentTooltip == "Sunrise 6:30 AM\nSunset 6:45 PM\nSnowfall today 0.5 in",
        "Current conditions were not formatted for display");
    Assert(view.Hourly[1].Icon == "weather-showers" && view.Hourly[1].Temperature == "11°" &&
        view.Hourly[3].Icon == "weather-windy" && view.Hourly[3].Tooltip.Contains("Wind 26 mph"),
        "Hourly display formatting changed");
    var tornado = presentation.Create(result with {WeatherCode = 19, WindSpeed = 25.1}, null, now);
    Assert(tornado.Icon == "weather-tornado" && tornado.Wind.Value == "25.1 mph",
        "Tornado precedence or wind threshold formatting changed");
    var windy = presentation.Create(result with {WindSpeed = 25}, null, now);
    Assert(windy.Icon == "weather-showers", "Wind at the threshold must not use the wind icon");
    CheckAlerts(presentation, result, now);
    Assert(result.Sunrise == "6:30 AM" && result.Sunset == "6:45 PM",
        "Today's local sunrise and sunset were not mapped");
    Assert(result.Hourly.Count == 6, "Forecast must contain exactly six hours");
    Assert(result.Hourly.Select(hour => hour.Time).SequenceEqual(expectedTimes), "Incorrect local hour window");
    Assert(result.Hourly.Select(hour => hour.Temperature).SequenceEqual(new double[] {10, 11, 12, 13, 14, 15}),
        "Hourly temperatures do not match selected hours");
    Assert(result.Hourly.Select(hour => hour.IsDay).SequenceEqual(new[] {true, false, false, false, false, false}),
        "Hourly day/night status was not mapped");
    Assert(result.Hourly.Select(hour => hour.WeatherCode).SequenceEqual(new[] {0, 61, 1, 0, 0, 0}),
        "Hourly weather codes were not mapped");
    Assert(result.Hourly.Select(hour => hour.WindSpeed).SequenceEqual(new double[] {10, 20, 25, 26, 30, 40}),
        "Hourly wind speeds were not mapped");
    Assert(result.Hourly[0].Conditions == "Clear sky" && result.Hourly[1].Conditions == "Slight rain",
        "Hourly conditions were not mapped");
    Assert(!result.Precipitation.IsPrecipitating && result.Precipitation.Periods.Count == 5 &&
        result.Precipitation.Periods[0].StartTime == now.ToUnixTimeSeconds() / 900 * 900 &&
        result.Precipitation.Periods[1].Rain && result.Precipitation.Periods[2].Snow &&
        result.Precipitation.Periods[3].Rain,
        "15-minute rain, showers, snow, and interval start times were not mapped");
    var localNow = TimeZoneInfo.ConvertTime(now, TimeZoneInfo.FindSystemTimeZoneById(timezone));
    var firstForecastDate = DateOnly.FromDateTime(localNow.DateTime);
    if (localNow.Hour >= 6)
        firstForecastDate = firstForecastDate.AddDays(1);
    Assert(result.Daily.Count == 6, "Daily forecast must contain six forecast days");
    Assert(result.Daily.Select(day => day.Date).SequenceEqual(
        Enumerable.Range(0, 6).Select(i => firstForecastDate.AddDays(i).ToString("yyyy-MM-dd"))),
        "Incorrect daily forecast dates");
    var firstForecastIsToday = firstForecastDate == DateOnly.FromDateTime(localNow.DateTime);
    Assert(firstForecastIsToday
        ? result.Daily[0].High == 21 && result.Daily[0].Low == 1 && result.Daily[0].Conditions == "Clear sky"
        : result.Daily[0].High == 22 && result.Daily[0].Low == 2 && result.Daily[0].Conditions == "Slight rain",
        "Daily forecast values were not mapped");
    Assert(result.Daily[0].Sunrise == "6:30 AM" && result.Daily[0].Sunset == "6:45 PM",
        "Daily sunrise and sunset were not mapped");
    Assert(result.SnowfallToday == 0.5 &&
        view.Daily[0].Tooltip.Contains(firstForecastIsToday ? "Snowfall 0.5 in" : "Snowfall 1 in"),
        "Expected snowfall totals were not mapped to current and daily tooltips");
    var noSnow = presentation.Create(result with
    {
        SnowfallToday = 0,
        Daily = result.Daily.Select(day => day with {Snowfall = 0}).ToArray(),
    }, null, now);
    Assert(noSnow.CurrentTooltip == "Sunrise 6:30 AM\nSunset 6:45 PM" &&
        noSnow.Daily.All(day => !day.Tooltip.Contains("Snowfall")),
        "Zero snowfall must be omitted from current and daily tooltips");
    var firstWindSpeed = firstForecastIsToday ? 21 : 22;
    Assert(result.Daily.Select(day => day.WindSpeedMax).SequenceEqual(
        Enumerable.Range(0, 6).Select(i => (double)(firstWindSpeed + i))),
        "Daily maximum wind speeds were not mapped");
    Assert(WeatherCodeDescription.Describe(19) == "Funnel cloud (tornado or waterspout)",
        "Code 19 description was not mapped");
    Assert(handler.ForecastUri is not null &&
        handler.ForecastUri.Query.Contains(
            "current=temperature_2m,relative_humidity_2m,apparent_temperature,weather_code,wind_speed_10m,wind_direction_10m,is_day,rain,showers,snowfall") &&
        handler.ForecastUri.Query.Contains("hourly=temperature_2m,weather_code,is_day,wind_speed_10m") &&
        handler.ForecastUri.Query.Contains("minutely_15=rain,showers,snowfall") &&
        handler.ForecastUri.Query.Contains(
            "daily=weather_code,temperature_2m_max,temperature_2m_min,wind_speed_10m_max,sunrise,sunset,snowfall_sum") &&
        handler.ForecastUri.Query.Contains("forecast_days=8") &&
        handler.ForecastUri.Query.Contains("timezone=auto") &&
        handler.ForecastUri.Query.Contains("timeformat=unixtime") &&
        handler.ForecastUri.Query.Contains("temperature_unit=fahrenheit") &&
        handler.ForecastUri.Query.Contains("wind_speed_unit=mph") &&
        handler.ForecastUri.Query.Contains("snowfall_unit=inch"), "Forecast request parameters are incorrect");
}

static void CheckAlerts(WeatherPresentation presentation, WidgetWeather weather, DateTimeOffset now)
{
    var seconds = now.ToUnixTimeSeconds();
    PrecipitationForecast Forecast(bool wet, params string[] values) => new(wet,
        values.Select((value, index) => new PrecipitationPeriod(seconds + index * 900,
            value.Contains('r'), value.Contains('s'))).ToArray());
    WeatherView Render(string location, PrecipitationForecast forecast, AlertState? state) =>
        presentation.Create(weather with {Location = location, Precipitation = forecast}, state, now);

    var current = Render("City", Forecast(true, "r", "r", "r", "r", "r"), null);
    Assert(current.Alert is null, "Continuing precipitation must not alert");
    current = Render("City", Forecast(false, "", "", "", "", "r"), current.AlertState);
    Assert(current.Alert?.Title == "Rain expected", "Rain at the one-hour boundary must alert");
    current = Render("City", Forecast(false, "", "", "", "r", "r"), current.AlertState);
    Assert(current.Alert is null, "An existing precipitation alert must not repeat");
    current = Render("City", Forecast(true, "r", "r", "r", "r", "r"), current.AlertState);
    current = Render("City", Forecast(false, "", "s", "s", "", ""), current.AlertState);
    Assert(current.Alert?.Title == "Snow expected", "A new episode must alert after precipitation stops");
    current = Render("Another City", Forecast(false, "rs", "rs", "", "", ""), current.AlertState);
    Assert(current.Alert?.Title == "Rain and snow expected" && current.Alert.Body.Contains("Another City"),
        "A new location must get its own alert");
    current = Render("Cancelled", Forecast(false, "", "r", "r", "", ""), current.AlertState);
    current = Render("Cancelled", Forecast(false, "", "", "", "", ""), current.AlertState);
    current = Render("Cancelled", Forecast(false, "", "r", "r", "", ""), current.AlertState);
    Assert(current.Alert?.Title == "Rain expected", "A cancelled forecast must be able to alert again");
}

static async Task CheckIncompletePrecipitationAsync()
{
    var now = new DateTimeOffset(2026, 1, 1, 12, 30, 0, TimeSpan.Zero);
    foreach (var problem in new[] {"future", "current", "gap"})
    {
        using var http = new HttpClient(new ForecastHandler(CreateResponse(
            "UTC", now.AddMinutes(-90), incompletePrecipitation: problem == "future",
            incompleteCurrentPrecipitation: problem == "current", precipitationGap: problem == "gap")));
        var client = new OpenMeteoClient(http, new FixedClock(now));
        try
        {
            await client.GetForecastAsync(new GeocodedLocation("Test", 0, 0, null, null), "celsius");
            throw new Exception("Incomplete precipitation data was accepted");
        }
        catch (InvalidDataException ex) when (ex.Message.Contains("Precipitation forecast"))
        {
        }
    }
}

static async Task CheckCurrentPrecipitationAsync()
{
    var now = new DateTimeOffset(2026, 1, 1, 12, 30, 0, TimeSpan.Zero);
    foreach (var kind in new[] {"rain", "showers", "snowfall"})
    {
        using var http = new HttpClient(new ForecastHandler(CreateResponse(
            "UTC", now.AddMinutes(-90), currentPrecipitation: kind)));
        var client = new OpenMeteoClient(http, new FixedClock(now));
        var result = await client.GetForecastAsync(new GeocodedLocation("Test", 0, 0, null, null), "celsius");
        Assert(result.Precipitation.IsPrecipitating, $"Current {kind} was not detected");
    }
    using var boundaryHttp = new HttpClient(new ForecastHandler(CreateResponse(
        "UTC", now.AddMinutes(-90), previousCurrentInterval: true, currentPrecipitation: "rain")));
    var boundaryClient = new OpenMeteoClient(boundaryHttp, new FixedClock(now));
    var boundaryResult = await boundaryClient.GetForecastAsync(
        new GeocodedLocation("Test", 0, 0, null, null), "celsius");
    Assert(!boundaryResult.Precipitation.IsPrecipitating,
        "A refresh crossing a 15-minute boundary must use the latest precipitation interval");
}

static void CheckForecastDescriptions()
{
    var expected = new Dictionary<int, string>
    {
        [0] = "Clear sky", [1] = "Mainly clear", [2] = "Partly cloudy", [3] = "Overcast",
        [45] = "Fog", [48] = "Depositing rime fog",
        [51] = "Light drizzle", [53] = "Moderate drizzle", [55] = "Dense drizzle",
        [56] = "Light freezing drizzle", [57] = "Dense freezing drizzle",
        [61] = "Slight rain", [63] = "Moderate rain", [65] = "Heavy rain",
        [66] = "Light freezing rain", [67] = "Heavy freezing rain",
        [71] = "Slight snowfall", [73] = "Moderate snowfall", [75] = "Heavy snowfall",
        [77] = "Snow grains", [80] = "Slight rain showers", [81] = "Moderate rain showers",
        [82] = "Violent rain showers", [85] = "Slight snow showers", [86] = "Heavy snow showers",
        [95] = "Thunderstorm", [96] = "Thunderstorm with slight hail", [97] = "Heavy thunderstorm",
        [99] = "Thunderstorm with heavy hail",
    };
    foreach (var (code, description) in expected)
        Assert(WeatherCodeDescription.Describe(code) == description, $"Incorrect weather description for {code}");
    Assert(WeatherCodeDescription.Describe(19) == "Funnel cloud (tornado or waterspout)" &&
        WeatherCodeDescription.Describe(999) == "Unknown conditions (code 999)",
        "Weather descriptions must retain the existing fallback");
}

static async Task CheckIncompleteWindAsync()
{
    var now = new DateTimeOffset(2026, 1, 1, 12, 30, 0, TimeSpan.Zero);
    foreach (var daily in new[] {false, true})
    {
        using var http = new HttpClient(new ForecastHandler(CreateResponse(
            "UTC", now.AddMinutes(-90), incompleteHourlyWind: !daily, incompleteDailyWind: daily)));
        var client = new OpenMeteoClient(http, new FixedClock(now));
        try
        {
            await client.GetForecastAsync(new GeocodedLocation("Test", 0, 0, null, null), "celsius");
            throw new Exception("Incomplete wind data was accepted");
        }
        catch (InvalidDataException ex) when (ex.Message.Contains(daily ? "Daily forecast" : "Hourly forecast"))
        {
        }
    }
}

static async Task CheckIncompleteCurrentWindDirectionAsync()
{
    var now = new DateTimeOffset(2026, 1, 1, 12, 30, 0, TimeSpan.Zero);
    using var http = new HttpClient(new ForecastHandler(CreateResponse(
        "UTC", now.AddMinutes(-90), incompleteCurrentWindDirection: true)));
    var client = new OpenMeteoClient(http, new FixedClock(now));
    try
    {
        await client.GetForecastAsync(new GeocodedLocation("Test", 0, 0, null, null), "celsius");
        throw new Exception("Missing current wind direction was accepted");
    }
    catch (InvalidDataException ex) when (ex.Message.Contains("required measurement"))
    {
    }
}

static async Task CheckIncompleteForecastAsync()
{
    var now = new DateTimeOffset(2026, 1, 1, 12, 30, 0, TimeSpan.Zero);
    using var http = new HttpClient(new ForecastHandler(CreateResponse("UTC", now.AddMinutes(-90), incomplete: true)));
    var client = new OpenMeteoClient(http, new FixedClock(now));
    try
    {
        await client.GetForecastAsync(new GeocodedLocation("Test", 0, 0, null, null), "celsius");
        throw new Exception("Incomplete hourly data was accepted");
    }
    catch (InvalidDataException ex) when (ex.Message.Contains("Hourly forecast"))
    {
    }
}

static async Task CheckIncompleteDailyForecastAsync()
{
    var now = new DateTimeOffset(2026, 1, 1, 12, 30, 0, TimeSpan.Zero);
    using var http = new HttpClient(new ForecastHandler(
        CreateResponse("UTC", now.AddMinutes(-90), incompleteDaily: true)));
    var client = new OpenMeteoClient(http, new FixedClock(now));
    try
    {
        await client.GetForecastAsync(new GeocodedLocation("Test", 0, 0, null, null), "celsius");
        throw new Exception("Incomplete daily data was accepted");
    }
    catch (InvalidDataException ex) when (ex.Message.Contains("Daily forecast"))
    {
    }
}

static async Task CheckIncompleteSnowfallAsync()
{
    var now = new DateTimeOffset(2026, 1, 1, 12, 30, 0, TimeSpan.Zero);
    using var http = new HttpClient(new ForecastHandler(
        CreateResponse("UTC", now.AddMinutes(-90), incompleteSnowfall: true)));
    var client = new OpenMeteoClient(http, new FixedClock(now));
    try
    {
        await client.GetForecastAsync(new GeocodedLocation("Test", 0, 0, null, null), "celsius");
        throw new Exception("Incomplete snowfall data was accepted");
    }
    catch (InvalidDataException ex) when (ex.Message.Contains("snowfall"))
    {
    }
}

static async Task CheckIncompleteSunriseSunsetAsync()
{
    var now = new DateTimeOffset(2026, 1, 1, 12, 30, 0, TimeSpan.Zero);
    using var http = new HttpClient(new ForecastHandler(
        CreateResponse("UTC", now.AddMinutes(-90), incompleteSunrise: true)));
    var client = new OpenMeteoClient(http, new FixedClock(now));
    try
    {
        await client.GetForecastAsync(new GeocodedLocation("Test", 0, 0, null, null), "celsius");
        throw new Exception("Incomplete sunrise data was accepted");
    }
    catch (InvalidDataException ex) when (ex.Message.Contains("sunrise and sunset"))
    {
    }
}

static string CreateResponse(
    string timezone, DateTimeOffset firstHour, bool incomplete = false, bool incompleteDaily = false,
    bool incompleteHourlyWind = false, bool incompleteDailyWind = false, bool incompleteSunrise = false,
    bool incompleteCurrentWindDirection = false, DateTimeOffset? now = null,
    bool incompletePrecipitation = false, bool incompleteCurrentPrecipitation = false,
    bool precipitationGap = false, string? currentPrecipitation = null, bool previousCurrentInterval = false,
    bool incompleteSnowfall = false)
{
    var times = Enumerable.Range(0, 6).Select(i => firstHour.AddHours(i).ToUnixTimeSeconds()).ToArray();
    var currentTime = (now ?? firstHour.AddMinutes(90)).ToUnixTimeSeconds() / 900 * 900;
    var zone = TimeZoneInfo.FindSystemTimeZoneById(timezone);
    var reference = firstHour.AddHours(1);
    var offset = zone.GetUtcOffset(reference);
    var today = TimeZoneInfo.ConvertTime(reference, zone).Date;
    var firstDay = new DateTimeOffset(today.AddDays(-1), offset);
    return JsonSerializer.Serialize(new
    {
        timezone,
        utc_offset_seconds = (int)offset.TotalSeconds,
        current = new
        {
            time = currentTime - (previousCurrentInterval ? 900 : 0),
            temperature_2m = 10,
            apparent_temperature = 9,
            relative_humidity_2m = 50,
            wind_speed_10m = 5,
            wind_direction_10m = incompleteCurrentWindDirection ? (int?)null : 225,
            weather_code = 61,
            is_day = 1,
            rain = incompleteCurrentPrecipitation ? (double?)null : currentPrecipitation == "rain" ? 0.1 : 0,
            showers = currentPrecipitation == "showers" ? 0.1 : 0,
            snowfall = currentPrecipitation == "snowfall" ? 0.1 : 0,
        },
        minutely_15 = new
        {
            time = Enumerable.Range(0, 6).Select(i =>
                currentTime + i * 900 + (precipitationGap && i == 3 ? 900 : 0)).ToArray(),
            rain = new double?[] {0, 0, 0.1, 0, 0, 0},
            showers = new double?[] {0, 0, 0, 0, 0.1, 0},
            snowfall = incompletePrecipitation
                ? new double?[] {0, 0, 0, null, 0, 0}
                : new double?[] {0, 0, 0, 0.1, 0, 0},
        },
        hourly = new
        {
            time = times,
            temperature_2m = incomplete ? new double?[] {10, 11, null, 13, 14, 15} :
                new double?[] {10, 11, 12, 13, 14, 15},
            weather_code = new[] {0, 61, 1, 0, 0, 0},
            is_day = new[] {1, 0, 0, 0, 0, 0},
            wind_speed_10m = incompleteHourlyWind
                ? new double?[] {10, 20, null, 26, 30, 40}
                : new double?[] {10, 20, 25, 26, 30, 40},
        },
        daily = new
        {
            time = Enumerable.Range(0, 8).Select(i => firstDay.AddDays(i).ToUnixTimeSeconds()).ToArray(),
            temperature_2m_max = incompleteDaily
                ? new double?[] {20, 21, null, 23, 24, 25, 26, 27}
                : new double?[] {20, 21, 22, 23, 24, 25, 26, 27},
            temperature_2m_min = Enumerable.Range(0, 8).ToArray(),
            weather_code = new[] {0, 0, 61, 0, 0, 0, 0, 0},
            wind_speed_10m_max = incompleteDailyWind
                ? new double?[] {20, 21, null, 23, 24, 25, 26, 27}
                : new double?[] {20, 21, 22, 23, 24, 25, 26, 27},
            sunrise = Enumerable.Range(0, 8)
                .Select(i => (long?)(firstDay.AddDays(i).AddHours(6.5).ToUnixTimeSeconds()))
                .Select((time, index) => incompleteSunrise && index == 1 ? null : time)
                .ToArray(),
            sunset = Enumerable.Range(0, 8)
                .Select(i => (long?)(firstDay.AddDays(i).AddHours(18.75).ToUnixTimeSeconds()))
                .ToArray(),
            snowfall_sum = incompleteSnowfall
                ? new double?[] {0, 0.5, null, 1.5, 2, 2.5, 3, 3.5}
                : Enumerable.Range(0, 8).Select(i => (double?)(i * 0.5)).ToArray(),
        },
    });
}

static void Assert(bool condition, string message)
{
    if (!condition)
        throw new Exception(message);
}

sealed class FixedClock(DateTimeOffset now) : TimeProvider
{
    public override DateTimeOffset GetUtcNow() => now;
}

sealed class ForecastHandler(string response) : HttpMessageHandler
{
    public Uri? ForecastUri { get; private set; }

    protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
    {
        var uri = request.RequestUri ?? throw new Exception("Missing request URI");
        var body = uri.Host == "geocoding-api.open-meteo.com"
            ? """{"results":[{"name":"Test City","latitude":1,"longitude":2,"country":"Country"}]}"""
            : response;
        if (uri.Host == "api.open-meteo.com")
            ForecastUri = uri;
        return Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK)
        {
            Content = new StringContent(body, Encoding.UTF8, "application/json"),
        });
    }
}
