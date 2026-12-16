namespace GameScoreboard.Server;

// The production client uses Supabase. Never initialize a database, run schema
// patches, or expose the old controllers when this archived host is started.
public class Program
{
    public static void Main(string[] args)
    {
        var builder = WebApplication.CreateBuilder(args);
        var app = builder.Build();
        app.Run(async context =>
        {
            context.Response.StatusCode = StatusCodes.Status410Gone;
            context.Response.Headers.CacheControl = "no-store";
            await context.Response.WriteAsJsonAsync(new
            {
                message = "This TeamArena API is retired. Reload TeamArena to sign in.",
                site = "https://drew-834.github.io/TeamArena/"
            });
        });
        app.Run();
    }
}
