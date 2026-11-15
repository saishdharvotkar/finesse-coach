export type Wellness = {
  id: string; // YYYY-MM-DD
  restingHR?: number | null;
  hrv?: number | null;
  sleepSecs?: number | null;
  sleepScore?: number | null;
  weight?: number | null;
  vo2max?: number | null;
  steps?: number | null;
  ctl?: number | null;
  atl?: number | null;
};

export type Activity = {
  id: string;
  /** UTC start, e.g. 2026-11-13T22:02:54Z */
  start_date?: string;
  start_date_local: string;
  type: string;
  name: string;
  distance?: number | null;
  moving_time?: number | null;
  average_heartrate?: number | null;
  max_heartrate?: number | null;
  icu_training_load?: number | null;
  icu_hr_zone_times?: number[] | null;
  average_cadence?: number | null;
  total_elevation_gain?: number | null;
};

/** A lap or detected interval inside an activity. */
export type Lap = {
  type?: string;
  distance?: number | null;
  moving_time?: number | null;
  average_heartrate?: number | null;
  max_heartrate?: number | null;
  average_cadence?: number | null;
  total_elevation_gain?: number | null;
};
export type ActivityDetail = Activity & { icu_intervals?: Lap[] | null };

export type IntervalsAccount = { athleteId: string; apiKey: string };

async function get<T>(account: IntervalsAccount, path: string, params: Record<string, string>): Promise<T> {
  const url = new URL(`https://intervals.icu/api/v1/athlete/${account.athleteId}/${path}`);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  const res = await fetch(url, {
    headers: {
      Authorization: `Basic ${btoa(`API_KEY:${account.apiKey}`)}`,
      // Intervals rejects requests without a User-Agent.
      "User-Agent": "finesse-coach/0.1",
    },
  });
  if (!res.ok) throw new Error(`Intervals ${path} returned ${res.status}`);
  return (await res.json()) as T;
}

/** One activity with its laps/intervals. */
export async function fetchActivityDetail(account: IntervalsAccount, id: string): Promise<ActivityDetail> {
  const res = await fetch(`https://intervals.icu/api/v1/activity/${id}?intervals=true`, {
    headers: { Authorization: `Basic ${btoa(`API_KEY:${account.apiKey}`)}`, "User-Agent": "finesse-coach/0.1" },
  });
  if (!res.ok) throw new Error(`Intervals activity ${id} returned ${res.status}`);
  return (await res.json()) as ActivityDetail;
}

export const fetchActivities = (account: IntervalsAccount, oldest: string, newest: string) =>
  get<Activity[]>(account, "activities", { oldest, newest });

export const fetchWellness = (account: IntervalsAccount, oldest: string, newest: string) =>
  get<Wellness[]>(account, "wellness", { oldest, newest });

export async function fetchRecent(account: IntervalsAccount, oldest: string, newest: string) {
  const [wellness, activities] = await Promise.all([
    get<Wellness[]>(account, "wellness", { oldest, newest }),
    get<Activity[]>(account, "activities", { oldest, newest }),
  ]);
  return { wellness, activities };
}
