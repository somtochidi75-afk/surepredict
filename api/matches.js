export default async function handler(req, res) {
  const scope = req.query?.scope || "today";

  try {
    // Example: ESPN soccer scoreboard fallback so the app gets real JSON
    const endpoint =
      "https://site.api.espn.com/apis/site/v2/sports/soccer/eng.1/scoreboard";
    const response = await fetch(endpoint);

    if (!response.ok) {
      return res.status(200).json({
        scope,
        matches: [],
        source: "espn-fallback",
        warning: `Upstream returned ${response.status}`,
      });
    }

    const data = await response.json();
    const events = Array.isArray(data?.events) ? data.events : [];

    const matches = events.map((event) => {
      const comp = event.competitions?.[0];
      const home = comp?.competitors?.find((c) => c.homeAway === "home");
      const away = comp?.competitors?.find((c) => c.homeAway === "away");
      return {
        id: event.id,
        name: event.name,
        date: event.date,
        status: event.status?.type?.state || "scheduled",
        homeTeam: home?.team?.displayName || "Home",
        awayTeam: away?.team?.displayName || "Away",
        homeScore: home?.score ?? null,
        awayScore: away?.score ?? null,
      };
    });

    return res.status(200).json({
      scope,
      timezone: "Africa/Lagos",
      count: matches.length,
      matches,
    });
  } catch (err) {
    return res.status(200).json({
      scope,
      matches: [],
      error: err instanceof Error ? err.message : "Failed to load matches",
    });
  }
}
