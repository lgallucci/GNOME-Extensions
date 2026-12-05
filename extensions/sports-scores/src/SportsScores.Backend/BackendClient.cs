public static class BackendClient
{
    public static async Task FetchAsync(HttpClient client, string address, Stream output,
        CancellationToken cancellationToken)
    {
        if (!Uri.TryCreate(address, UriKind.Absolute, out var uri) ||
            uri.Scheme != Uri.UriSchemeHttps || !uri.IsDefaultPort || uri.UserInfo.Length != 0 ||
            uri.Host is not ("site.api.espn.com" or "statsapi.mlb.com" or "a.espncdn.com"))
            throw new ArgumentException("Invalid API or logo URL.");

        using var response = await client.GetAsync(uri, HttpCompletionOption.ResponseHeadersRead, cancellationToken);
        response.EnsureSuccessStatusCode();
        await response.Content.CopyToAsync(output, cancellationToken);
    }
}
