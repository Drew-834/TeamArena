using GameScoreboard.Models;
using GameScoreboard.Data;

namespace GameScoreboard.Services;

public sealed record ReviewChoice(TeamMember Member, string Period);
public sealed record TrackerReceipt(int Members, int Snapshots);
public sealed record TrackerChange(int Id, string Name, string Department,
    Dictionary<string,string> Values, double Score, int? Rank = null,
    double? RphGoal = null, double? AppEffGoal = null, double? PmEffGoal = null,
    double? WarrantyAttachGoal = null, double? AccAttachGoal = null);

public sealed record TrackerDraft(string Revision, List<TeamMember> Members, List<MetricRecord> Records)
{
    public string Original(int id, string key) =>
        Records.FirstOrDefault(r => r.TeamMemberId == id &&
           r.MetricKey.Equals(key, StringComparison.OrdinalIgnoreCase))?.Value ?? "";

    // Missing fields and empty cells are never implicit delete commands.
    public Dictionary<string,string> Changes(int id, Dictionary<string,string> inputs) =>
        inputs.Where(x => !string.IsNullOrWhiteSpace(x.Value) && x.Value.Trim() != Original(id,x.Key).Trim())
              .ToDictionary(x => x.Key, x => x.Value.Trim(), StringComparer.OrdinalIgnoreCase);

    private string? lastRequest;
    private Guid requestId;

    public object Request(string period, List<TrackerChange> changes)
    {
        var content = System.Text.Json.JsonSerializer.Serialize(new {period,changes});
        if (content != lastRequest)
        {
            requestId = Guid.NewGuid();
            lastRequest = content;
        }
        return new {requestId, revision = Revision, period, changes};
    }
}
