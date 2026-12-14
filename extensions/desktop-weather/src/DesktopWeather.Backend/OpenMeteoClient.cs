using System.Globalization;
using System.Net.Http.Json;
using System.Text.Json;
using System.Text.Json.Serialization;

internal sealed class OpenMeteoClient
{
    private static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web);
    private readonly HttpClient _httpClient;
    private readonly TimeProvider _clock;

    public OpenMeteoClient(HttpClient httpClient, TimeProvider? clock = null)
    {
        _httpClient = httpClient;
        _clock = clock ?? TimeProvider.System;
    }

    public async Task<GeocodedLocation> FindLocationAsync(string city)
    {
        var geocodingUrl = "https://geocoding-api.open-meteo.com/v1/search?count=1&language=en&format=json&name="
            + Uri.EscapeDataString(city.Trim());
        var response = await _httpClient.GetFromJsonAsync<GeocodingResponse>(geocodingUrl, JsonOptions);
        var location = response?.Results?.FirstOrDefault()
            ?? throw new InvalidDataException($"No location found for '{city}'.");

        if (string.IsNullOrWhiteSpace(location.Name) || location.Latitude is null || location.Longitude is null)
            throw new InvalidDataException("Geocoding response is missing location data.");

        return new GeocodedLocation(
            location.Name,
            location.Latitude.Value,
            location.Longitude.Value,
            location.Admin1,
            location.Country);
    }

    public async Task<WeatherForecast> GetForecastAsync(GeocodedLocation location, string unit)
    {
        var latitude = location.Latitude.ToString(CultureInfo.InvariantCulture);
        var longitude = location.Longitude.ToString(CultureInfo.InvariantCulture);
        var weatherUrl = $"https://api.open-meteo.com/v1/forecast?latitude={latitude}&longitude={longitude}"
            + "&current=temperature_2m,relative_humidity_2m,apparent_temperature,weather_code,wind_speed_10m,wind_direction_10m,is_day,rain,showers,snowfall"
            + "&hourly=temperature_2m,weather_code,is_day,wind_speed_10m"
            + "&minutely_15=rain,showers,snowfall"
            + "&daily=weather_code,temperature_2m_max,temperature_2m_min,wind_speed_10m_max,sunrise,sunset,snowfall_sum"
            + "&timezone=auto&timeformat=unixtime&past_days=1&forecast_days=8"
            + $"&temperature_unit={unit}&wind_speed_unit={(unit == "fahrenheit" ? "mph" : "kmh")}"
            + $"&snowfall_unit={(unit == "fahrenheit" ? "inch" : "cm")}";
        var response = await _httpClient.GetFromJsonAsync<ForecastResponse>(weatherUrl, JsonOptions);
        var current = response?.Current
            ?? throw new InvalidDataException("Weather response is missing current conditions.");

        if (current.Temperature is null || current.FeelsLike is null || current.Humidity is null ||
            current.WindSpeed is null || current.WindDirection is null or < 0 or > 360 ||
            current.WeatherCode is null ||
            current.IsDay is not (0 or 1))
            throw new InvalidDataException("Weather response is missing a required measurement.");

        var conditions = new CurrentConditions(
            current.Temperature.Value,
            current.FeelsLike.Value,
            current.Humidity.Value,
            current.WindSpeed.Value,
            current.WindDirection.Value,
            current.WeatherCode.Value,
            current.IsDay == 1);
        var now = _clock.GetUtcNow();
        var timezone = GetTimezone(response!);
        var (sunrise, sunset) = SelectSunriseAndSunset(response!, now, timezone);
        return new WeatherForecast(conditions, sunrise, sunset,
            SelectTodaySnowfall(response!, now, timezone),
            SelectHourlyForecast(response!, now, timezone), SelectDailyForecast(response!, now, timezone),
            SelectPrecipitationForecast(response!, now));
    }

    private static PrecipitationForecast SelectPrecipitationForecast(ForecastResponse response, DateTimeOffset now)
    {
        var current = response.Current!;
        var forecast = response.Minutely15
            ?? throw new InvalidDataException("Weather response is missing 15-minute precipitation forecast.");
        if (!ValidPrecipitation(current.Rain) || !ValidPrecipitation(current.Showers) ||
            !ValidPrecipitation(current.Snowfall) || current.Time is null ||
            forecast.Time is null || forecast.Rain is null || forecast.Showers is null || forecast.Snowfall is null ||
            forecast.Time.Length != forecast.Rain.Length || forecast.Time.Length != forecast.Showers.Length ||
            forecast.Time.Length != forecast.Snowfall.Length)
            throw new InvalidDataException("Precipitation forecast is missing required measurements.");

        var nowSeconds = now.ToUnixTimeSeconds();
        var currentIndex = Array.FindLastIndex(forecast.Time, time => time <= nowSeconds);
        if (currentIndex < 0 || currentIndex + 5 >= forecast.Time.Length ||
            (forecast.Time[currentIndex] != current.Time && forecast.Time[currentIndex] - current.Time != 900) ||
            nowSeconds - forecast.Time[currentIndex] >= 900)
            throw new InvalidDataException("Precipitation forecast does not cover the next hour.");

        var isPrecipitating = current.Rain > 0 || current.Showers > 0 || current.Snowfall > 0;
        if (forecast.Time[currentIndex] != current.Time)
        {
            if (!ValidPrecipitation(forecast.Rain[currentIndex]) ||
                !ValidPrecipitation(forecast.Showers[currentIndex]) ||
                !ValidPrecipitation(forecast.Snowfall[currentIndex]))
                throw new InvalidDataException("Precipitation forecast is missing required measurements.");
            isPrecipitating = forecast.Rain[currentIndex] > 0 ||
                forecast.Showers[currentIndex] > 0 || forecast.Snowfall[currentIndex] > 0;
        }

        var periods = new List<PrecipitationPeriod>(5);
        for (var index = currentIndex + 1; index <= currentIndex + 5; index++)
        {
            if (forecast.Time[index] - forecast.Time[index - 1] != 900 ||
                !ValidPrecipitation(forecast.Rain[index]) || !ValidPrecipitation(forecast.Showers[index]) ||
                !ValidPrecipitation(forecast.Snowfall[index]))
                throw new InvalidDataException("Precipitation forecast is missing required measurements.");

            // Open-Meteo's precipitation sums cover the 15 minutes preceding each timestamp.
            periods.Add(new PrecipitationPeriod(forecast.Time[index] - 900,
                forecast.Rain[index] > 0 || forecast.Showers[index] > 0, forecast.Snowfall[index] > 0));
        }

        return new PrecipitationForecast(isPrecipitating, periods);
    }

    private static bool ValidPrecipitation(double? value) =>
        value is >= 0 && double.IsFinite(value.Value);

    private static TimeZoneInfo GetTimezone(ForecastResponse response)
    {
        if (string.IsNullOrWhiteSpace(response.Timezone))
            throw new InvalidDataException("Weather response is missing its timezone.");
        try
        {
            return TimeZoneInfo.FindSystemTimeZoneById(response.Timezone);
        }
        catch (Exception ex) when (ex is TimeZoneNotFoundException or InvalidTimeZoneException)
        {
            throw new InvalidDataException($"Invalid weather timezone '{response.Timezone}'.", ex);
        }
    }

    private static IReadOnlyList<HourlyConditions> SelectHourlyForecast(
        ForecastResponse response, DateTimeOffset now, TimeZoneInfo timezone)
    {
        var hourly = response.Hourly
            ?? throw new InvalidDataException("Weather response is missing hourly forecast.");
        if (hourly.Time is null || hourly.Temperature is null || hourly.WeatherCode is null ||
            hourly.IsDay is null || hourly.WindSpeed is null ||
            hourly.Time.Length != hourly.Temperature.Length || hourly.Time.Length != hourly.WeatherCode.Length ||
            hourly.Time.Length != hourly.IsDay.Length || hourly.Time.Length != hourly.WindSpeed.Length)
            throw new InvalidDataException("Hourly forecast is missing required measurements.");
        var currentIndex = Array.FindLastIndex(hourly.Time, time => time <= now.ToUnixTimeSeconds());
        var startIndex = currentIndex - 1;
        if (startIndex < 0 || currentIndex + 4 >= hourly.Time.Length)
            throw new InvalidDataException("Hourly forecast does not cover the requested hours.");

        var result = new List<HourlyConditions>(6);
        for (var index = startIndex; index <= currentIndex + 4; index++)
        {
            if (index > startIndex && hourly.Time[index] - hourly.Time[index - 1] != 3600 ||
                hourly.Temperature[index] is null || hourly.WeatherCode[index] is null ||
                hourly.IsDay[index] is not (0 or 1) || hourly.WindSpeed[index] is null)
                throw new InvalidDataException("Hourly forecast is missing required measurements.");

            var time = TimeZoneInfo.ConvertTime(DateTimeOffset.FromUnixTimeSeconds(hourly.Time[index]), timezone);
            result.Add(new HourlyConditions(
                time.ToString("hh:mm", CultureInfo.InvariantCulture),
                hourly.Temperature[index]!.Value,
                hourly.WeatherCode[index]!.Value,
                hourly.IsDay[index] == 1,
                hourly.WindSpeed[index]!.Value));
        }
        return result;
    }

    private static IReadOnlyList<DailyConditions> SelectDailyForecast(
        ForecastResponse response, DateTimeOffset now, TimeZoneInfo timezone)
    {
        var daily = response.Daily
            ?? throw new InvalidDataException("Weather response is missing daily forecast.");
        if (daily.Time is null || daily.High is null || daily.Low is null || daily.WeatherCode is null ||
            daily.WindSpeedMax is null || daily.Sunrise is null || daily.Sunset is null ||
            daily.SnowfallSum is null ||
            daily.Time.Length != daily.High.Length || daily.Time.Length != daily.Low.Length ||
            daily.Time.Length != daily.WeatherCode.Length || daily.Time.Length != daily.WindSpeedMax.Length ||
            daily.Time.Length != daily.Sunrise.Length || daily.Time.Length != daily.Sunset.Length ||
            daily.Time.Length != daily.SnowfallSum.Length ||
            response.UtcOffsetSeconds is null ||
            Math.Abs((long)response.UtcOffsetSeconds.Value) > 86400)
            throw new InvalidDataException("Daily forecast is missing required measurements.");

        // Open-Meteo's daily Unix timestamps use the response's fixed UTC offset.
        var dates = daily.Time.Select(time => DateOnly.FromDateTime(
            DateTimeOffset.FromUnixTimeSeconds(time).AddSeconds(response.UtcOffsetSeconds.Value).UtcDateTime)).ToArray();
        var localNow = TimeZoneInfo.ConvertTime(now, timezone);
        var firstForecastDate = DateOnly.FromDateTime(localNow.DateTime);
        if (localNow.Hour >= 6)
            firstForecastDate = firstForecastDate.AddDays(1);
        var startIndex = Array.IndexOf(dates, firstForecastDate);
        if (startIndex < 0 || startIndex + 5 >= dates.Length)
            throw new InvalidDataException("Daily forecast does not cover the requested days.");

        var result = new List<DailyConditions>(6);
        for (var index = startIndex; index < startIndex + 6; index++)
        {
            if (dates[index] != firstForecastDate.AddDays(index - startIndex) ||
                daily.High[index] is null || daily.Low[index] is null || daily.WeatherCode[index] is null ||
                daily.WindSpeedMax[index] is null || !ValidPrecipitation(daily.SnowfallSum[index]) ||
                daily.Sunrise[index] is not long sunrise ||
                daily.Sunset[index] is not long sunset)
                throw new InvalidDataException("Daily forecast is missing required measurements.");
            result.Add(new DailyConditions(
                dates[index].ToString("yyyy-MM-dd", CultureInfo.InvariantCulture),
                FormatLocalTime(sunrise, dates[index], timezone),
                FormatLocalTime(sunset, dates[index], timezone),
                daily.High[index]!.Value, daily.Low[index]!.Value, daily.WeatherCode[index]!.Value,
                daily.WindSpeedMax[index]!.Value, daily.SnowfallSum[index]!.Value));
        }
        return result;
    }

    private static double SelectTodaySnowfall(ForecastResponse response, DateTimeOffset now, TimeZoneInfo timezone)
    {
        var daily = response.Daily
            ?? throw new InvalidDataException("Weather response is missing daily forecast.");
        if (daily.Time is null || daily.SnowfallSum is null ||
            daily.Time.Length != daily.SnowfallSum.Length || response.UtcOffsetSeconds is null ||
            Math.Abs((long)response.UtcOffsetSeconds.Value) > 86400 ||
            daily.SnowfallSum.Any(value => !ValidPrecipitation(value)))
            throw new InvalidDataException("Daily forecast is missing required snowfall measurements.");

        var today = DateOnly.FromDateTime(TimeZoneInfo.ConvertTime(now, timezone).DateTime);
        for (var index = 0; index < daily.Time.Length; index++)
        {
            var date = DateOnly.FromDateTime(DateTimeOffset.FromUnixTimeSeconds(daily.Time[index])
                .AddSeconds(response.UtcOffsetSeconds.Value).UtcDateTime);
            if (date == today)
                return daily.SnowfallSum[index]!.Value;
        }
        throw new InvalidDataException("Daily forecast does not include today's snowfall.");
    }

    private static (string Sunrise, string Sunset) SelectSunriseAndSunset(
        ForecastResponse response, DateTimeOffset now, TimeZoneInfo timezone)
    {
        var daily = response.Daily
            ?? throw new InvalidDataException("Weather response is missing daily forecast.");
        if (daily.Time is null || daily.Sunrise is null || daily.Sunset is null ||
            daily.Time.Length != daily.Sunrise.Length || daily.Time.Length != daily.Sunset.Length ||
            response.UtcOffsetSeconds is null ||
            Math.Abs((long)response.UtcOffsetSeconds.Value) > 86400)
            throw new InvalidDataException("Daily forecast is missing sunrise and sunset.");

        var dates = daily.Time.Select(time => DateOnly.FromDateTime(
            DateTimeOffset.FromUnixTimeSeconds(time).AddSeconds(response.UtcOffsetSeconds.Value).UtcDateTime)).ToArray();
        var today = DateOnly.FromDateTime(TimeZoneInfo.ConvertTime(now, timezone).DateTime);
        var index = Array.IndexOf(dates, today);
        if (index < 0 || daily.Sunrise[index] is not long sunrise || daily.Sunset[index] is not long sunset)
            throw new InvalidDataException("Daily forecast does not include today's sunrise and sunset.");

        return (FormatLocalTime(sunrise, today, timezone), FormatLocalTime(sunset, today, timezone));
    }

    private static string FormatLocalTime(long unixTime, DateOnly expectedDate, TimeZoneInfo timezone)
    {
        DateTimeOffset localTime;
        try
        {
            localTime = TimeZoneInfo.ConvertTime(DateTimeOffset.FromUnixTimeSeconds(unixTime), timezone);
        }
        catch (ArgumentOutOfRangeException ex)
        {
            throw new InvalidDataException("Weather response contains an invalid sunrise or sunset time.", ex);
        }

        if (DateOnly.FromDateTime(localTime.DateTime) != expectedDate)
            throw new InvalidDataException("Weather response contains a sunrise or sunset for the wrong date.");
        return localTime.ToString("h:mm tt", CultureInfo.InvariantCulture);
    }

    private sealed record GeocodingResponse(LocationResponse[]? Results);

    private sealed record LocationResponse(
        string? Name,
        double? Latitude,
        double? Longitude,
        string? Admin1,
        string? Country);

    private sealed record ForecastResponse(
        CurrentWeatherResponse? Current,
        HourlyWeatherResponse? Hourly,
        DailyWeatherResponse? Daily,
        [property: JsonPropertyName("minutely_15")] MinutelyWeatherResponse? Minutely15,
        string? Timezone,
        [property: JsonPropertyName("utc_offset_seconds")] int? UtcOffsetSeconds);

    private sealed record MinutelyWeatherResponse(
        long[]? Time,
        [property: JsonPropertyName("rain")] double?[]? Rain,
        [property: JsonPropertyName("showers")] double?[]? Showers,
        [property: JsonPropertyName("snowfall")] double?[]? Snowfall);

    private sealed record HourlyWeatherResponse(
        long[]? Time,
        [property: JsonPropertyName("temperature_2m")] double?[]? Temperature,
        [property: JsonPropertyName("weather_code")] int?[]? WeatherCode,
        [property: JsonPropertyName("is_day")] int?[]? IsDay,
        [property: JsonPropertyName("wind_speed_10m")] double?[]? WindSpeed);

    private sealed record DailyWeatherResponse(
        long[]? Time,
        [property: JsonPropertyName("temperature_2m_max")] double?[]? High,
        [property: JsonPropertyName("temperature_2m_min")] double?[]? Low,
        [property: JsonPropertyName("weather_code")] int?[]? WeatherCode,
        [property: JsonPropertyName("wind_speed_10m_max")] double?[]? WindSpeedMax,
        [property: JsonPropertyName("sunrise")] long?[]? Sunrise,
        [property: JsonPropertyName("sunset")] long?[]? Sunset,
        [property: JsonPropertyName("snowfall_sum")] double?[]? SnowfallSum);

    private sealed record CurrentWeatherResponse(
        long? Time,
        [property: JsonPropertyName("temperature_2m")] double? Temperature,
        [property: JsonPropertyName("apparent_temperature")] double? FeelsLike,
        [property: JsonPropertyName("relative_humidity_2m")] int? Humidity,
        [property: JsonPropertyName("wind_speed_10m")] double? WindSpeed,
        [property: JsonPropertyName("wind_direction_10m")] int? WindDirection,
        [property: JsonPropertyName("weather_code")] int? WeatherCode,
        [property: JsonPropertyName("is_day")] int? IsDay,
        [property: JsonPropertyName("rain")] double? Rain,
        [property: JsonPropertyName("showers")] double? Showers,
        [property: JsonPropertyName("snowfall")] double? Snowfall);
}
