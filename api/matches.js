const LAGOS_TZ = 'Africa/Lagos';

function getLagosDateString(offsetDays = 0) {
  const date = new Date(Date.now() + offsetDays * 86400000);
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: LAGOS_TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

function getLagosKickoff(isoString) {
  if (!isoString) return 'TBD';
  const d = new Date(isoString);
  if (Number.isNaN(d.getTime())) return 'TBD';
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: LAGOS_TZ,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(d);
}

function mapStatus(state) {
  if (state === 'in') return 'LIVE';
  if (state === 'post') return 'FINISHED';
  return 'UPCOMING';
}

export default async function handler(req, res) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 's-maxage=30, stale-while-revalidate=60');

  if (req.method === 'OPTIONS') {
    return res.status(200).json({ ok: true });
  }

  const scope = String(req.query?.scope || 'today').toLowerCase();
  const competitionFilter = String(req.query?.competition || 'ALL');
  const statusFilter = String(req.query?.status || 'ALL').toUpperCase();
  const dateFilter = String(req.query?.date || '');

  const lagosToday = getLagosDateString(0);
  const lagosTomorrow = getLagosDateString(1);

  const leagues = [
    { id: 'eng.1', name: 'English Premier League' },
    { id: 'esp.1', name: 'La Liga' },
    { id: 'ita.1', name: 'Serie A' },
    { id: 'ger.1', name: 'Bundesliga' },
    { id: 'fra.1', name: 'Ligue 1' },
    { id: 'uefa.champions', name: 'UEFA Champions League' },
  ];

  const datesToFetch = [-1, 0, 1, 2].map((d) => getLagosDateString(d).replace(/-/g, ''));
  const allMatches = [];
  const errors = [];

  for (const league of leagues) {
    for (const yyyymmdd of datesToFetch) {
      const url = `https://site.api.espn.com/apis/site/v2/sports/soccer/${league.id}/scoreboard?dates=${yyyymmdd}`;
      try {
        const response = await fetch(url, { headers: { Accept: 'application/json' } });
        if (!response.ok) continue;
        const json = await response.json();
        const events = Array.isArray(json?.events) ? json.events : [];

        for (const ev of events) {
          const comp = ev?.competitions?.[0];
          const competitors = Array.isArray(comp?.competitors) ? comp.competitors : [];
          const home = competitors.find((c) => c.homeAway === 'home') || competitors[0];
          const away = competitors.find((c) => c.homeAway === 'away') || competitors[1];
          if (!home || !away) continue;

          const kickoffIso = ev?.date || comp?.date || '';
          const matchDate = kickoffIso
            ? new Intl.DateTimeFormat('en-CA', {
                timeZone: LAGOS_TZ,
                year: 'numeric',
                month: '2-digit',
                day: '2-digit',
              }).format(new Date(kickoffIso))
            : lagosToday;

          const state = ev?.status?.type?.state || 'pre';
          const status = mapStatus(state);
          const id = `${league.id}-${ev.id}`;

          if (allMatches.some((m) => m.id === id)) continue;

          allMatches.push({
            id,
            competitionId: league.id,
            competition: league.name,
            competitionLogo: json?.leagues?.[0]?.logos?.[0]?.href || null,
            date: matchDate,
            kickoff: getLagosKickoff(kickoffIso),
            timezone: LAGOS_TZ,
            status,
            statusDetail: ev?.status?.type?.shortDetail || status,
            minute: status === 'LIVE' ? ev?.status?.displayClock || 'LIVE' : null,
            homeTeam: home?.team?.displayName || home?.team?.name || 'Home',
            awayTeam: away?.team?.displayName || away?.team?.name || 'Away',
            homeLogo: home?.team?.logo || null,
            awayLogo: away?.team?.logo || null,
            homeScore: status === 'UPCOMING' ? null : Number(home?.score ?? 0),
            awayScore: status === 'UPCOMING' ? null : Number(away?.score ?? 0),
            venue: comp?.venue?.fullName || null,
            source: 'ESPN Scoreboard',
          });
        }
      } catch (err) {
        errors.push(`${league.id} (${yyyymmdd}): ${err?.message || 'fetch failed'}`);
      }
    }
  }

  const counts = {
    all: allMatches.length,
    live: allMatches.filter((m) => m.status === 'LIVE').length,
    today: allMatches.filter((m) => m.date === lagosToday).length,
    tomorrow: allMatches.filter((m) => m.date === lagosTomorrow).length,
    upcoming: allMatches.filter((m) => m.status === 'UPCOMING').length,
    finished: allMatches.filter((m) => m.status === 'FINISHED').length,
    postponed: 0,
  };

  let filtered = allMatches;
  if (dateFilter) {
    filtered = filtered.filter((m) => m.date === dateFilter);
  } else if (scope === 'live') {
    filtered = filtered.filter((m) => m.status === 'LIVE');
  } else if (scope === 'today') {
    filtered = filtered.filter((m) => m.date === lagosToday);
  } else if (scope === 'tomorrow') {
    filtered = filtered.filter((m) => m.date === lagosTomorrow);
  } else if (scope === 'upcoming') {
    filtered = filtered.filter((m) => m.status === 'UPCOMING');
  } else if (scope === 'finished') {
    filtered = filtered.filter((m) => m.status === 'FINISHED');
  }

  if (competitionFilter !== 'ALL') {
    filtered = filtered.filter((m) => m.competitionId === competitionFilter);
  }
  if (statusFilter !== 'ALL') {
    filtered = filtered.filter((m) => m.status === statusFilter);
  }

  return res.status(200).json({
    matches: filtered,
    total: filtered.length,
    counts,
    timezone: LAGOS_TZ,
    lagosToday,
    lagosTomorrow,
    errors: errors.slice(0, 10),
    message: filtered.length === 0 ? 'No matches found for this filter.' : null,
    lastUpdated: new Date().toISOString(),
  });
}
