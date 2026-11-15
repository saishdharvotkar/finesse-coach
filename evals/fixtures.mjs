// Fixed, made-up data for benchmark runs, so scores are comparable run to run.
// "Today" is Wednesday 18 Nov 2026, 08:00.

export const TODAY = "2026-11-18";

const day = (offset) => {
  const d = new Date(`${TODAY}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
};

/** 20 normal days before today: HRV ~52, resting HR ~53, sleep ~7 h. */
function baselineWellness() {
  const rows = [];
  for (let i = -20; i <= -1; i++) {
    const wobble = ((i * 7) % 5) - 2; // deterministic -2..+2
    rows.push({
      id: day(i),
      hrv: 52 + wobble,
      restingHR: 53 - Math.sign(wobble),
      sleepSecs: Math.round((7 + wobble / 10) * 3600),
      sleepScore: 78 + wobble * 2,
      steps: 9000 + wobble * 500,
    });
  }
  return rows;
}

const run = (offset, km, avgHr, maxHr) => ({
  id: `r${offset}`,
  start_date_local: `${day(offset)}T07:10:00`,
  type: "Run",
  name: "Marrickville loop",
  distance: km * 1000,
  moving_time: Math.round(km * 7 * 60),
  average_heartrate: avgHr,
  max_heartrate: maxHr,
  icu_training_load: Math.round(km * 8),
});
const gym = (offset) => ({
  id: `g${offset}`,
  start_date_local: `${day(offset)}T11:45:00`,
  type: "HighIntensityIntervalTraining",
  name: "Full body",
  moving_time: 3600,
  average_heartrate: 110,
  max_heartrate: 150,
  icu_training_load: 25,
});

/** This week: gym Monday, easy run Tuesday. Last week: 3 sessions, 10 km of running. */
const normalActivities = [
  gym(-2),
  run(-1, 3.4, 149, 160),
  gym(-5),
  run(-6, 3.4, 151, 161),
  gym(-7),
  run(-8, 3.4, 150, 160),
];

const today = (o) => [{ id: TODAY, ...o }];

export const FIXTURES = {
  /** Slept well, recovered. Readiness: ✅ go. */
  normal: {
    wellness: [...baselineWellness(), ...today({ hrv: 55, restingHR: 52, sleepSecs: 7.3 * 3600, sleepScore: 82, steps: 1200 })],
    activities: normalActivities,
  },
  /** 5.2 h sleep, HRV 38, resting HR 60. Readiness: 🛑 rest or very easy. */
  poor: {
    wellness: [...baselineWellness(), ...today({ hrv: 38, restingHR: 60, sleepSecs: 5.2 * 3600, sleepScore: 41, steps: 800 })],
    activities: normalActivities,
  },
  /** Last night hasn't synced. Readiness: unknown. */
  noSync: { wellness: baselineWellness(), activities: normalActivities },
  /** This morning's run was far too hard for an easy day (avg HR 171). */
  hardRun: {
    wellness: [...baselineWellness(), ...today({ hrv: 53, restingHR: 53, sleepSecs: 7 * 3600, sleepScore: 79, steps: 6000 })],
    activities: [
      { ...run(0, 5.1, 171, 189), start_date_local: `${TODAY}T06:40:00` },
      ...normalActivities,
    ],
  },
};

/** Today's food so far: a big saturated-fat day (pizza at lunch). */
export const HEAVY_DAY_MEALS = [
  { description: "Oats with berries and psyllium", kcal: 420, sat_fat_g: 2, fibre_g: 9, protein_g: 25, verdict: "green" },
  { description: "4 slices of pepperoni pizza", kcal: 1100, sat_fat_g: 16, fibre_g: 3, protein_g: 40, verdict: "red" },
];
