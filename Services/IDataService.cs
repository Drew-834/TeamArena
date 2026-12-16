using GameScoreboard.Models;
using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using GameScoreboard.Data;

namespace GameScoreboard.Services
{
    public interface IDataService
    {
        Task<List<TeamMember>> GetTeamMembersAsync(string? department = null);
        Task<TeamMember?> GetTeamMemberByIdAsync(int id);
        Task AddTeamMemberAsync(TeamMember member);
        Task UpdateTeamMemberAsync(TeamMember member);
        Task DeleteTeamMemberAsync(int id);
        Task SaveMetricRecordsForPeriodAsync(int memberId, string period, List<MetricRecord> records);
        Task<List<MetricRecord>> GetMetricRecordsAsync(int? memberId = null, string? period = null);
        Task SavePodSnapshotAsync(GameScoreboard.Models.PodSnapshot snapshot);
        Task<List<GameScoreboard.Models.PodSnapshot>> GetPodSnapshotsAsync(string? podName = null);
        Task<GameScoreboard.Models.PodSnapshot?> GetPodSnapshotByIdAsync(int id);
        Task<int> CleanupDuplicatesAsync();
    }
}
