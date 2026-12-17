using System.Net.Http.Headers;
using System.Net.Http.Json;
using Microsoft.JSInterop;

namespace GameScoreboard.Services;

public sealed class ArenaSession : IDisposable
{
    private const string Saved = "teamarena.zyegglxcyrhpouvsalxf.refresh.v1";
    private readonly IJSRuntime js;
    private readonly HttpClient http;
    private readonly SemaphoreSlim refreshLock = new(1, 1);
    private string? token, refresh;
    private long expiry;
    private bool remember;
    public string Role { get; private set; } = "";
    public bool Pending => Role == "pending";
    public bool Approved => Role is "advisor" or "admin" or "owner";
    public bool IsAdmin => Role is "admin" or "owner";
    public bool IsOwner => Role == "owner";
    public event Action? Revoked;
    public record Access(string Role);
    private record Tokens(string access_token, string refresh_token, long expires_in);

    public ArenaSession(IJSRuntime js, IConfiguration config)
    {
        this.js = js;
        http = new HttpClient { BaseAddress = new Uri(config["SupabaseUrl"]!) };
        http.DefaultRequestHeaders.Add("apikey", config["SupabasePublishableKey"]);
    }

    private static string Address(string user) => user.Contains('@') ? user.Trim().ToLowerInvariant()
        : user.Trim().ToLowerInvariant() + "@staff.teamarena.invalid";

    public async Task Restore()
    {
        refresh = await js.InvokeAsync<string?>("localStorage.getItem", Saved);
        remember = refresh != null;
        if (!remember) refresh = await js.InvokeAsync<string?>("sessionStorage.getItem", Saved);
        if (refresh != null) await LoadRole();
    }

    public async Task Login(string name, string password, bool save)
    {
        remember = save;
        await GetToken("password", new { email = Address(name), password });
        await LoadRole();
    }

    public Task CheckMembership() => LoadRole();

    private async Task LoadRole()
    {
        Role = (await Query<Access>("session", new {})).Role;
        if (!Approved && !Pending)
        {
            await Clear();
            throw new InvalidOperationException("Access has not been approved. Contact your TeamArena owner.");
        }
    }

    public async Task Register(string email, string password)
    {
        using var r = await http.PostAsJsonAsync("auth/v1/signup", new { email = email.Trim(), password });
        if (!r.IsSuccessStatusCode)
            throw new InvalidOperationException("Could not request verification. Check the email and password, or try again later.");
    }

    public async Task Join(string name, string password, string key)
    {
        using var r = await http.PostAsJsonAsync("functions/v1/team-join", new { name, password, key });
        if (!r.IsSuccessStatusCode)
            throw new InvalidOperationException((int)r.StatusCode switch
            {
                409 => "Username unavailable. Choose another or sign in if you already registered.",
                403 => "This link is inactive or the signup limit was reached. Ask your leader for the current link.",
                _ => "Could not register. Check the username and password and try again."
            });
    }

    public Task<T> Signup<T>(string action, object args) =>
        Send<T>("rest/v1/rpc/signup_card", new { action, args });

    public Task<T> Review<T>(string action, object args) =>
        Send<T>("rest/v1/rpc/signup_review", new { action, args });

    public async Task Activate(string name, string password, string code)
    {
        using var r = await http.PostAsJsonAsync("functions/v1/team-access", new { action="activate", name, password, code });
        if (!r.IsSuccessStatusCode)
            throw new InvalidOperationException("Activation failed. Check your username, code and password.");
    }

    private async Task GetToken(string kind, object args)
    {
        using var response = await http.PostAsJsonAsync("auth/v1/token?grant_type=" + kind, args);
        if (!response.IsSuccessStatusCode)
        {
            if (kind == "refresh_token" && (int)response.StatusCode is 400 or 401)
                await Clear();
            throw new InvalidOperationException(kind == "password" ? "Check your sign-in details and email verification." : "Please sign in again.");
        }
        var result = (await response.Content.ReadFromJsonAsync<Tokens>())!;
        token = result.access_token;
        refresh = result.refresh_token;
        expiry = DateTimeOffset.UtcNow.ToUnixTimeSeconds() + result.expires_in;
        await js.InvokeVoidAsync((remember ? "sessionStorage" : "localStorage") + ".removeItem", Saved);
        await js.InvokeVoidAsync((remember ? "localStorage" : "sessionStorage") + ".setItem", Saved, refresh);
    }

    public Task<T> Query<T>(string action, object args) =>
        Send<T>("rest/v1/rpc/arena", new { action, args });

    public Task<System.Text.Json.JsonElement> Standings(string? known) =>
        Send<System.Text.Json.JsonElement>("rest/v1/rpc/arena_standings",new { known });

    public Task<System.Text.Json.JsonElement> LeadershipSync(string action, object args) =>
        Send<System.Text.Json.JsonElement>("rest/v1/rpc/leadership_sync", new { action, args });

    public Task<T> Rewards<T>(string action, object args) =>
        Send<T>("rest/v1/rpc/champion_rewards", new { action, args });

    public Task<T> Manage<T>(object payload) => Send<T>("functions/v1/team-access", payload);

    private async Task<T> Send<T>(string url, object body)
    {
        await refreshLock.WaitAsync();
        try
        {
            if (refresh == null) throw new InvalidOperationException("Sign in first.");
            if (token == null || DateTimeOffset.UtcNow.ToUnixTimeSeconds() >= expiry - 60)
                await GetToken("refresh_token", new { refresh_token = refresh });
        }
        finally { refreshLock.Release(); }
        using var request = new HttpRequestMessage(HttpMethod.Post, url) { Content = JsonContent.Create(body) };
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
        using var response = await http.SendAsync(request);
        if ((int)response.StatusCode is 401 or 403)
        {
            await Clear();
            throw new InvalidOperationException("This account does not currently have access.");
        }
        if ((int)response.StatusCode == 409 && url == "rest/v1/rpc/arena")
            throw new InvalidOperationException("The roster or period changed. Reload and review the current values before saving.");
        if (!response.IsSuccessStatusCode)
            throw new InvalidOperationException("TeamArena could not complete the request. Check the input and retry.");
        return (await response.Content.ReadFromJsonAsync<T>())!;
    }

    public async Task Logout()
    {
        try
        {
            using var request = new HttpRequestMessage(HttpMethod.Post,"auth/v1/logout?scope=local");
            request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
            using var response = await http.SendAsync(request);
        }
        finally { await Clear(); }
    }

    private async Task Clear()
    {
        token = refresh = null;
        Role = "";
        await js.InvokeVoidAsync("localStorage.removeItem", Saved);
        await js.InvokeVoidAsync("sessionStorage.removeItem", Saved);
        await js.InvokeVoidAsync("sessionStorage.removeItem", "termsAccepted");
        Revoked?.Invoke();
    }

    public void Dispose() { http.Dispose(); refreshLock.Dispose(); }
}
