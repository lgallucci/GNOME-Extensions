using System.Globalization;

internal sealed record AlertState(string? Location, bool? SawDry, bool? SawWet);
internal sealed record WeatherAlert(string Title, string Body);
internal sealed record WeatherStat(string Caption, string Value);
internal sealed record HourView(string Time, string Temperature, string Tooltip, string AccessibleName, string Icon);
internal sealed record DayView(string Time, string High, string Low, string Tooltip, string AccessibleName, string Icon);
internal sealed record WeatherView(
    string Location, string Temperature, string Conditions, string Icon, string CurrentTooltip,
    WeatherStat FeelsLike, WeatherStat Humidity, WeatherStat Wind,
    IReadOnlyList<HourView> Hourly, IReadOnlyList<DayView> Daily, string Status,
    AlertState AlertState, WeatherAlert? Alert);

internal sealed class WeatherPresentation
{
    public WeatherView Create(WidgetWeather weather, AlertState? previous, DateTimeOffset now)
    {
        var currentIcon = Icon(weather.WeatherCode, weather.IsDay, IsWindy(weather.WindSpeed, weather.WindUnit));
        var roundedWind = Round(weather.WindSpeed);
        var displayedWind = IsWindy(weather.WindSpeed, weather.WindUnit) &&
            !IsWindy(roundedWind, weather.WindUnit)
            ? weather.WindSpeed.ToString(CultureInfo.InvariantCulture)
            : roundedWind.ToString(CultureInfo.InvariantCulture);
        var hourly = weather.Hourly.Select(hour =>
        {
            var windy = IsWindy(hour.WindSpeed, weather.WindUnit);
            var tooltip = windy ? $"{hour.Conditions} · Wind {hour.WindSpeed.ToString(CultureInfo.InvariantCulture)} {weather.WindUnit}"
                : hour.Conditions;
            var temp = Round(hour.Temperature);
            return new HourView(hour.Time, $"{temp}°", tooltip,
                $"{hour.Time}, {tooltip}, {temp} degrees", Icon(hour.WeatherCode, hour.IsDay, windy));
        }).ToArray();
        var daily = weather.Daily.Select(day =>
        {
            var windy = IsWindy(day.WindSpeedMax, weather.WindUnit);
            var tooltip = day.Conditions;
            if (day.Snowfall > 0)
                tooltip += $" · Snowfall {FormatSnowfall(day.Snowfall)} {weather.SnowfallUnit}";
            if (windy)
                tooltip += $" · Max wind {day.WindSpeedMax.ToString(CultureInfo.InvariantCulture)} {weather.WindUnit}";
            var high = Round(day.High);
            var low = Round(day.Low);
            var date = DateOnly.ParseExact(day.Date, "yyyy-MM-dd", CultureInfo.InvariantCulture);
            return new DayView(date.ToString("ddd dd", CultureInfo.CurrentCulture), $"{high}°", $"{low}°", tooltip,
                $"{day.Date}, {tooltip}, high {high} degrees, low {low} degrees",
                Icon(day.WeatherCode, true, windy));
        }).ToArray();
        var (state, alert) = CheckAlert(weather.Location, weather.Precipitation, previous, now.ToUnixTimeSeconds());
        var currentTooltip = $"Sunrise {weather.Sunrise}\nSunset {weather.Sunset}";
        if (weather.SnowfallToday > 0)
            currentTooltip += $"\nSnowfall today {FormatSnowfall(weather.SnowfallToday)} {weather.SnowfallUnit}";
        return new WeatherView(weather.Location, $"{Round(weather.Temperature)}°{weather.TemperatureUnit}",
            weather.Conditions, currentIcon, currentTooltip,
            new WeatherStat("FEELS LIKE", $"{Round(weather.FeelsLike)}°"),
            new WeatherStat("HUMIDITY", $"{weather.Humidity}%"),
            new WeatherStat($"WIND TO {WindDirection(weather.WindDirection)}", $"{displayedWind} {weather.WindUnit}"),
            hourly, daily, $"Open-Meteo · Updated {now.ToLocalTime().ToString("hh:mm tt", CultureInfo.CurrentCulture)}",
            state, alert);
    }

    private static double Round(double value) => Math.Floor(value + 0.5);
    private static string FormatSnowfall(double value) => value.ToString("0.#", CultureInfo.CurrentCulture);
    private static bool IsWindy(double speed, string unit) => speed > (unit == "mph" ? 25 : 25 * 1.609344);

    private static string WindDirection(int degrees)
    {
        string[] directions = ["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE",
            "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW"];
        return directions[(int)Math.Floor(((degrees + 180) % 360) / 22.5 + 0.5) % directions.Length];
    }

    private static string Icon(int code, bool isDay, bool windy) => code switch
    {
        19 => "weather-tornado",
        _ when windy => "weather-windy",
        0 => isDay ? "weather-clear" : "weather-clear-night",
        1 or 2 => isDay ? "weather-few-clouds" : "weather-few-clouds-night",
        3 => "weather-overcast",
        45 or 48 => "weather-fog",
        51 or 53 or 55 or 56 or 57 => "weather-showers-scattered",
        61 or 63 or 65 or 66 or 67 or 80 or 81 or 82 => "weather-showers",
        71 or 73 or 75 or 77 or 85 or 86 => "weather-snow",
        95 or 96 or 97 or 99 => "weather-storm",
        _ => "weather-severe-alert",
    };

    private static (AlertState State, WeatherAlert? Alert) CheckAlert(
        string location, PrecipitationForecast forecast, AlertState? previous, long now)
    {
        var sawDry = previous?.Location == location ? previous.SawDry : null;
        var sawWet = previous?.Location == location ? previous.SawWet : null;
        var wet = forecast.IsPrecipitating;
        var periods = forecast.Periods.Where(period => period.StartTime <= now + 3600 &&
            period.StartTime + 900 > now).ToArray();
        if (sawDry is not null)
        {
            if (!wet && sawWet == true)
                sawDry = sawWet = null;
            else if (!wet)
                sawDry = true;
            else if (sawDry == true)
                sawWet = true;
            if (!wet && !periods.Any(period => period.Rain || period.Snow))
                sawDry = sawWet = null;
        }

        var previousWet = wet;
        foreach (var period in periods)
        {
            var periodWet = period.Rain || period.Snow;
            if (!previousWet && periodWet && sawDry is null)
            {
                var kind = period.Rain && period.Snow ? "Rain and snow" : period.Snow ? "Snow" : "Rain";
                return (new AlertState(location, !wet, false),
                    new WeatherAlert($"{kind} expected", $"{kind} may start in {location} within the next hour."));
            }
            previousWet = periodWet;
        }
        return (new AlertState(location, sawDry, sawWet), null);
    }
}
