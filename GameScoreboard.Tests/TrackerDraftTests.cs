using GameScoreboard.Data;
using GameScoreboard.Models;
using GameScoreboard.Services;
using System.Text.Json;

public class TrackerDraftTests
{
    const string Period = "2026-03-01";
    private static TrackerDraft Draft() => new("revision", new(), new() {
        new MetricRecord { TeamMemberId = 1, Period = Period, MetricKey = "RPH", Value = "100" },
        new MetricRecord { TeamMemberId = 1, Period = Period, MetricKey = "Surveys", Value = "8" }
    });

    [Fact]
    public void BlankAndUnchangedCellsAreOmittedWhileZeroIsRetained()
    {
        var draft = Draft();
        var patch = draft.Changes(1,new() {["RPH"]=" 100 ",["Surveys"]=" ",["AppEff"]="0"});
        Assert.Equal("AppEff",Assert.Single(patch).Key);
        Assert.Equal("0",patch["AppEff"]);
        Assert.Empty(draft.Changes(2,new() {["RPH"]=""}));
    }

    [Fact]
    public void RetryKeepsIdUntilContentChanges()
    {
        var draft = Draft();
        var changes = new List<TrackerChange> { new(1,"A","First",new() {["RPH"]="12"},75) };
        string Id() => JsonSerializer.SerializeToElement(draft.Request(Period,changes)).GetProperty("requestId").ToString();
        var first = Id();
        Assert.Equal(first,Id());
        changes[0].Values["RPH"]="13";
        Assert.NotEqual(first,Id());
    }

    [Fact]
    public void PreviewDoesNotChangeLiveProfiles()
    {
        var profile = new TeamMember { Id=1, Name="A", Department="Original", RphGoal=10 };
        var preview = profile.DraftCopy();
        preview.Department = "New";
        preview.RphGoal = 20;
        Assert.Equal("Original",profile.Department);
        Assert.Equal(10,profile.RphGoal);
    }
}
