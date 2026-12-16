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
        client = "v2", m.Id, m.Name, m.Department, m.Role, m.AvatarUrl, m.TotalExperience, m.CompanyRank,
        m.RphGoal, m.AppEffGoal, m.PmEffGoal, m.WarrantyAttachGoal, m.AccAttachGoal
    };
    public async Task AddTeamMemberAsync(TeamMember member) =>
        member.Id = await session.Query<int>("create", Profile(member));
    public Task UpdateTeamMemberAsync(TeamMember member) => session.Query<int>("update", Profile(member));
    public Task DeleteTeamMemberAsync(int id) => throw new NotSupportedException("Roster deletion is disabled.");
    public Task<int> CleanupDuplicatesAsync() => Task.FromResult(0);

    public Task<TrackerDraft> LoadTrackerAsync(string period) =>
        session.Query<TrackerDraft>("tracker_draft", new { period });
    public Task<TrackerReceipt> CommitTrackerAsync(TrackerDraft draft, string period, List<TrackerChange> changes) =>
        session.Query<TrackerReceipt>("tracker_commit", draft.Request(period,changes));
    public Task<List<ReviewChoice>> GetReviewPickerAsync() =>
        session.Query<List<ReviewChoice>>("review_picker", new {});
    public Task<List<MetricRecord>> GetReviewDetailAsync(int id, string period) =>
        session.Query<List<MetricRecord>>("review_detail", new { id, period });
    public Task<List<MetricRecord>> GetMetricRecordsAsync(int? memberId = null, string? period = null) =>
        session.Query<List<MetricRecord>>("metrics", new { id = memberId, period });

    public Task SavePodSnapshotAsync(PodSnapshot snapshot) =>
        session.Query<bool>("save_snapshot", new {snapshot.PodName, snapshot.Label, snapshot.JsonData});
    public Task<List<PodSnapshot>> GetPodSnapshotsAsync(string podName, int offset = 0) =>
        session.Query<List<PodSnapshot>>("snapshot_page", new { podName, offset });
    public async Task<PodSnapshot?> GetPodSnapshotByIdAsync(int id) =>
        (await session.Query<List<PodSnapshot>>("snapshots", new { id })).SingleOrDefault();
}
