using Microsoft.JSInterop;
using System.Text.Json;

namespace GameScoreboard.Services;

// One session-scoped cache. Only the current projection is held, never the leadership source.
public sealed class CurrentArena(ArenaSession session, IJSRuntime js) : IAsyncDisposable
{
    private readonly SemaphoreSlim _reader = new(1,1);
    private IJSObjectReference? _scoring;
    private Standings? _current;
    private int _generation;

    public event Action? OutfitChanged;
    public void NotifyOutfitChanged() => OutfitChanged?.Invoke();

    public void Clear()
    {
        _generation++;
        _current = null;
    }

    public async Task<Standings> Read()
    {
        var generation = _generation;
        await _reader.WaitAsync();
        try
        {
            if (!session.Approved || generation != _generation) throw new InvalidOperationException();
            var packet = await session.Standings(_current?.Tag);
            if (_current is not null && packet.GetProperty("tag").GetString() == _current.Tag) return _current;
            _scoring ??= await js.InvokeAsync<IJSObjectReference>("import","./js/arena-scoring.js?v=4");
            var data = await _scoring.InvokeAsync<Standings>("standings", packet);
            if (!session.Approved || generation != _generation) throw new InvalidOperationException();
            _current = data;
            return data;
        }
        finally { _reader.Release(); }
    }

    public async ValueTask DisposeAsync()
    {
        if (_scoring is not null) await _scoring.DisposeAsync();
    }
}

public sealed record Standings(string Date, string Tag, ArenaGroup[] Groups, Advisor[] People)
{
    public string Period => DateOnly.ParseExact(Date,"yyyy-MM-dd").ToString("MMM d, yyyy");
    public IEnumerable<ArenaGroup> Teams => Groups.Where(g=>g.Key.StartsWith("pods/"));
    public IEnumerable<ArenaGroup> Departments => Groups.Where(g=>g.Key.StartsWith("departments/"));
    public ArenaGroup? Group(string? key) => Groups.FirstOrDefault(g=>g.Key.Equals(key,StringComparison.OrdinalIgnoreCase));
    public string Profile(Advisor p, string? from=null) =>
        $"champion/{Date}/{p.Id}" + (Group(from) is null ? "" : "?from="+Uri.EscapeDataString(from!));
}

public sealed record ArenaGroup(string Key, string Name, int[] Ids, Dictionary<int,string> Leaders,
                                ArenaMetric[] Stats, string Score)
{
    public bool IsTeam => Key.StartsWith("pods/");
    public double Order => double.TryParse(Score, System.Globalization.CultureInfo.InvariantCulture, out var n) ? n : -1;
}

public sealed record Advisor(int Id, string Name, int? Rank, string Team, string Department, bool Program,
                              string? Tier, string Score, string? Best, ArenaMetric[] Stats, string? Frame, string? Sound)
{
    public double Order => double.TryParse(Score, System.Globalization.CultureInfo.InvariantCulture, out var n) ? n : -1;
    public string TeamKey => "pods/"+Team.ToLowerInvariant();
    public string Initials => string.Concat(Name.Split(' ',StringSplitOptions.RemoveEmptyEntries).Take(2).Select(s=>s[0]));
    public string? Portrait => AvatarResolver.Resolve(Name) is { } url && !url.EndsWith("adam1.png") ? url : null;
}

public sealed record ArenaMetric(string Id,string Label,string Short,string Display,string Goal,string Tone,double Fill,double Mark,
                                 double? GoalValue,double? Attainment)
{
    public string Bar => FormattableString.Invariant($"--value:{Fill:F3}%;--target:{Mark:F3}%");
}
