using GameScoreboard.Models;
using GameScoreboard.Data;
namespace GameScoreboard.Services;

public sealed class SupabaseDataService(ArenaSession session) : IDataService
{
    public Task<List<TeamMember>> GetTeamMembersAsync(string? department = null) =>
        session.Query<List<TeamMember>>("members", new { department });

    public async Task<TeamMember?> GetTeamMemberByIdAsync(int id) =>
        (await session.Query<List<TeamMember>>("members", new { id })).SingleOrDefault();

    private static object Profile(TeamMember m) => new {
        m.Id, m.Name, m.Department, m.Role, m.AvatarUrl, m.TotalExperience, m.CompanyRank,
        m.RphGoal, m.AppEffGoal, m.PmEffGoal, m.WarrantyAttachGoal, m.AccAttachGoal
    };
    public async Task AddTeamMemberAsync(TeamMember member) =>
        member.Id = await session.Query<int>("create", Profile(member));
    public Task UpdateTeamMemberAsync(TeamMember member) => session.Query<int>("update", Profile(member));
    public Task DeleteTeamMemberAsync(int id) => throw new NotSupportedException("Roster deletion is disabled.");
    public Task<int> CleanupDuplicatesAsync() => Task.FromResult(0);

    public Task SaveMetricRecordsForPeriodAsync(int memberId, string period, List<MetricRecord> records) =>
        session.Query<bool>("save_metrics", new { id = memberId, period, records = records.Select(r => new { r.MetricKey, r.Value }) });
    public Task<List<MetricRecord>> GetMetricRecordsAsync(int? memberId = null, string? period = null) =>
        session.Query<List<MetricRecord>>("metrics", new { id = memberId, period });

    public Task SavePodSnapshotAsync(PodSnapshot snapshot) =>
        session.Query<bool>("save_snapshot", new {snapshot.PodName, snapshot.Label, snapshot.JsonData});
    public Task<List<PodSnapshot>> GetPodSnapshotsAsync(string? podName = null) =>
        session.Query<List<PodSnapshot>>("snapshots", new { podName });
    public async Task<PodSnapshot?> GetPodSnapshotByIdAsync(int id) =>
        (await session.Query<List<PodSnapshot>>("snapshots", new { id })).SingleOrDefault();
}
