using GameScoreboard.Models;

namespace GameScoreboard.Data
{
    public class MetricRecord
    {
        // Composite Key Part 1: Foreign Key to TeamMember
        public int TeamMemberId { get; set; }

        // Composite Key Part 2: The tracking period (e.g., "Mid-Jan 2024")
        public required string Period { get; set; }

        // Composite Key Part 3: The specific metric identifier (e.g., "GSP", "Revenue")
        public required string MetricKey { get; set; }

        // The value of the metric for this member during this period
        // Storing as string to handle different types initially, could refine later
        public string? Value { get; set; }

        // Navigation Property back to the TeamMember
        public TeamMember TeamMember { get; set; } = null!;
    }
}
