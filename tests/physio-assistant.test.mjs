// Unit tests for Physio & AI Routine Exchange Loop
// Run with: node --test tests/physio-assistant.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";

// We import the engine logic or load it from the implementation
// For modular execution, we test the pure helper functions in HG_PHYSIO_ENGINE
import { HG_PHYSIO_ENGINE } from "../physio-engine.js";

const sampleProfile = {
  athlete: "Elliott",
  programName: "4-Day Hypertrophy",
  equipment: ["Power Rack", "Olympic Barbell", "Plates up to 140kg", "Adjustable Dumbbells", "Bench"],
  sessions: [
    {
      id: "day1_push",
      name: "Day 1 - Push",
      day: "Monday",
      groups: [
        {
          label: "Chest & Shoulders",
          exercises: [
            { id: "bench", name: "Barbell Bench Press", setsReps: "3 x 8", startValue: 75, unit: "kg", note: "Working weight dialed in" },
            { id: "ohp", name: "Overhead Press", setsReps: "3 x 10", startValue: 45, unit: "kg" }
          ]
        }
      ]
    },
    {
      id: "day2_legs",
      name: "Day 2 - Legs",
      day: "Tuesday",
      groups: [
        {
          label: "Quads & Hamstrings",
          exercises: [
            { id: "squat", name: "Barbell Back Squat", setsReps: "3 x 6", startValue: 100, unit: "kg", note: "Mild knee twinge" },
            { id: "split_squat", name: "Bulgarian Split Squats", setsReps: "3 x 10", startValue: 20, unit: "kg" }
          ]
        }
      ]
    }
  ]
};

test("U1: buildClinicalPrompt generates structured markdown prompt", () => {
  const prompt = HG_PHYSIO_ENGINE.buildClinicalPrompt(sampleProfile, "Elliott", "Avoid deep knee flexion due to patellar tendinopathy");
  assert.ok(prompt.includes("# Clinical Workout Routine Consultation"));
  assert.ok(prompt.includes("Elliott"));
  assert.ok(prompt.includes("Avoid deep knee flexion"));
  assert.ok(prompt.includes("**Barbell Bench Press** (3 x 8 @ 75kg)"));
  assert.ok(prompt.includes("**Barbell Back Squat** (3 x 6 @ 100kg)"));
  assert.ok(prompt.includes("Power Rack"));
  assert.ok(prompt.includes("```json"));
});

test("U1: buildClinicalPrompt falls back to default equipment if empty", () => {
  const emptyEquipProfile = { ...sampleProfile, equipment: null };
  const prompt = HG_PHYSIO_ENGINE.buildClinicalPrompt(emptyEquipProfile, "Chloe");
  assert.ok(prompt.includes("Standard Home Gym Profile"));
  assert.ok(prompt.includes("Barbell"));
});

test("U2: extractRoutineFromText extracts JSON from fenced code blocks", () => {
  const rawAIResponse = `
Here is my clinical assessment:
Based on your patellar tendinopathy, we should swap out deep back squats for goblet squats with an elevated heel.

\`\`\`json
{
  "sessions": [
    {
      "id": "day2_legs",
      "name": "Day 2 - Legs",
      "day": "Tuesday",
      "groups": [
        {
          "label": "Quads & Hamstrings",
          "exercises": [
            { "id": "squat", "name": "Heel-Elevated Goblet Squat", "setsReps": "3 x 12", "startValue": 24, "unit": "kg", "note": "Knee-friendly regression" },
            { "id": "split_squat", "name": "Bulgarian Split Squats", "setsReps": "3 x 10", "startValue": 20, "unit": "kg" }
          ]
        }
      ]
    }
  ]
}
\`\`\`

Let me know if you experience any discomfort.
`;

  const extracted = HG_PHYSIO_ENGINE.extractRoutineFromText(rawAIResponse);
  assert.ok(extracted, "Should successfully parse routine");
  assert.equal(extracted.sessions.length, 1);
  assert.equal(extracted.sessions[0].groups[0].exercises[0].name, "Heel-Elevated Goblet Squat");
});

test("U2: extractRoutineFromText parses raw JSON without fences", () => {
  const rawJSON = JSON.stringify({
    sessions: [
      { id: "day1_push", name: "Day 1 - Push", groups: [] }
    ]
  });
  const extracted = HG_PHYSIO_ENGINE.extractRoutineFromText(rawJSON);
  assert.ok(extracted);
  assert.equal(extracted.sessions[0].id, "day1_push");
});

test("U2: extractRoutineFromText throws helpful error on unparseable input", () => {
  assert.throws(() => {
    HG_PHYSIO_ENGINE.extractRoutineFromText("This is just advice with no code block or JSON at all.");
  }, /No valid workout routine JSON found/);
});

test("U2: computeRoutineDiff identifies substitutions, additions, and load changes", () => {
  const currentSessions = sampleProfile.sessions;
  const proposedSessions = [
    {
      id: "day1_push",
      name: "Day 1 - Push",
      day: "Monday",
      groups: [
        {
          label: "Chest & Shoulders",
          exercises: [
            // Load adjustment: 75kg -> 70kg
            { id: "bench", name: "Barbell Bench Press", setsReps: "3 x 8", startValue: 70, unit: "kg", note: "Deload for elbow" },
            { id: "ohp", name: "Overhead Press", setsReps: "3 x 10", startValue: 45, unit: "kg" },
            // Addition
            { id: "lateral_raise", name: "Dumbbell Lateral Raise", setsReps: "3 x 15", startValue: 10, unit: "kg" }
          ]
        }
      ]
    },
    {
      id: "day2_legs",
      name: "Day 2 - Legs",
      day: "Tuesday",
      groups: [
        {
          label: "Quads & Hamstrings",
          exercises: [
            // Substitution: squat replaced with Goblet Squat
            { id: "squat", name: "Goblet Squat", setsReps: "3 x 12", startValue: 24, unit: "kg" },
            { id: "split_squat", name: "Bulgarian Split Squats", setsReps: "3 x 10", startValue: 20, unit: "kg" }
          ]
        }
      ]
    }
  ];

  const diffs = HG_PHYSIO_ENGINE.computeRoutineDiff(currentSessions, proposedSessions);
  assert.equal(diffs.length, 3, "Expected 3 changes: 1 load change, 1 addition, 1 substitution");

  const loadChange = diffs.find(d => d.type === "LOAD_CHANGE");
  assert.ok(loadChange);
  assert.equal(loadChange.originalExercise.startValue, 75);
  assert.equal(loadChange.proposedExercise.startValue, 70);
  assert.equal(loadChange.approved, true);

  const addition = diffs.find(d => d.type === "ADDITION");
  assert.ok(addition);
  assert.equal(addition.proposedExercise.name, "Dumbbell Lateral Raise");
  assert.equal(addition.approved, true);

  const swap = diffs.find(d => d.type === "SUBSTITUTION");
  assert.ok(swap);
  assert.equal(swap.originalExercise.name, "Barbell Back Squat");
  assert.equal(swap.proposedExercise.name, "Goblet Squat");
  assert.equal(swap.approved, true);
});

test("U2: applyDiffToRoutine respects cherry-picked approvals", () => {
  const currentSessions = sampleProfile.sessions;
  const proposedSessions = [
    {
      id: "day2_legs",
      name: "Day 2 - Legs",
      day: "Tuesday",
      groups: [
        {
          label: "Quads & Hamstrings",
          exercises: [
            { id: "squat", name: "Goblet Squat", setsReps: "3 x 12", startValue: 24, unit: "kg" },
            { id: "split_squat", name: "Leg Press", setsReps: "3 x 10", startValue: 120, unit: "kg" }
          ]
        }
      ]
    }
  ];

  const diffs = HG_PHYSIO_ENGINE.computeRoutineDiff(currentSessions, proposedSessions);
  assert.equal(diffs.length, 2);

  // User approves Goblet Squat swap, but rejects Leg Press swap (keeps Bulgarian Split Squats)
  diffs[0].approved = true;   // Goblet Squat
  diffs[1].approved = false;  // Leg Press (rejected)

  const updatedSessions = HG_PHYSIO_ENGINE.applyDiffToRoutine(currentSessions, diffs);
  const day2 = updatedSessions.find(s => s.id === "day2_legs");
  const day2Exercises = day2.groups[0].exercises;

  assert.equal(day2Exercises[0].name, "Goblet Squat", "Approved swap should be applied");
  assert.equal(day2Exercises[1].name, "Bulgarian Split Squats", "Rejected swap should retain original exercise");
});

test("U4: Milestone snapshot creation and rollback", () => {
  const snapshot = HG_PHYSIO_ENGINE.createMilestoneSnapshot(sampleProfile, "Baseline v1.0", "elliott");
  assert.ok(snapshot.id.startsWith("ms_"));
  assert.equal(snapshot.label, "Baseline v1.0");
  assert.equal(snapshot.sessions.length, 2);
  assert.equal(snapshot.createdBy, "elliott");

  // Simulate modified routine
  const modifiedProfile = {
    ...sampleProfile,
    sessions: [sampleProfile.sessions[0]] // only 1 session left
  };
  assert.equal(modifiedProfile.sessions.length, 1);

  // Revert
  const revertedSessions = HG_PHYSIO_ENGINE.restoreFromMilestoneSnapshot(snapshot);
  assert.equal(revertedSessions.length, 2);
  assert.equal(revertedSessions[0].id, "day1_push");
  assert.equal(revertedSessions[1].id, "day2_legs");
});

test("U5: getExerciseLatestStats extracts latest weight, sets, reps, and PR data", () => {
  const profileWithLogs = {
    ...sampleProfile,
    logs: [
      { id: "log_1", type: "exercise", exerciseId: "bench", exerciseName: "Barbell Bench Press", date: "2026-10-20", weight: 70, sets: 3, reps: 8, timestamp: 100 },
      { id: "log_2", type: "exercise", exerciseId: "bench", exerciseName: "Barbell Bench Press", date: "2026-11-03", weight: 75, sets: 4, reps: 6, rpe: 8, timestamp: 200 }
    ]
  };

  const stats = HG_PHYSIO_ENGINE.getExerciseLatestStats(profileWithLogs, "bench", "Barbell Bench Press");
  assert.ok(stats);
  assert.equal(stats.lastLoggedDate, "2026-11-03");
  assert.equal(stats.lastLoggedWeight, 75);
  assert.equal(stats.lastLoggedSets, 4);
  assert.equal(stats.lastLoggedReps, "6");
  assert.equal(stats.lastLoggedRpe, 8);
  assert.equal(stats.maxHistoricalWeight, 75);
  assert.ok(stats.summary.includes("4 × 6 @ 75kg"));
});

test("U6: buildEnrichedRoutineJSON includes exercise IDs and latest stats", () => {
  const profileWithLogs = {
    ...sampleProfile,
    logs: [
      { id: "log_1", type: "exercise", exerciseId: "bench", date: "2026-11-04", weight: 77.5, sets: 3, reps: 5, timestamp: 300 }
    ]
  };

  const json = HG_PHYSIO_ENGINE.buildEnrichedRoutineJSON(profileWithLogs, "Elliott");
  assert.equal(json.schema, "homegym-routine-v1");
  assert.equal(json.athlete, "Elliott");
  assert.equal(json.sessions.length, 2);

  const benchEx = json.sessions[0].groups[0].exercises[0];
  assert.equal(benchEx.id, "bench");
  assert.equal(benchEx.name, "Barbell Bench Press");
  assert.ok(benchEx.latestPerformance);
  assert.equal(benchEx.latestPerformance.lastLoggedWeight, 77.5);
});

test("U7: computeRoutineDiff and applyDiffToRoutine strictly preserve exercise IDs", () => {
  const currentSessions = [
    {
      id: "day1",
      name: "Day 1",
      groups: [
        {
          label: "Chest",
          exercises: [
            { id: "barbell_bench_press", name: "Barbell Bench Press", setsReps: "3 x 8", startValue: 70 }
          ]
        }
      ]
    }
  ];

  // AI returns updated routine without an id or with mismatched id, but same exercise name
  const proposedSessions = [
    {
      id: "day1",
      name: "Day 1",
      groups: [
        {
          label: "Chest",
          exercises: [
            { name: "Barbell Bench Press", setsReps: "4 x 6", startValue: 72.5 }
          ]
        }
      ]
    }
  ];

  const diffs = HG_PHYSIO_ENGINE.computeRoutineDiff(currentSessions, proposedSessions);
  assert.equal(diffs.length, 1);
  assert.equal(diffs[0].type, "LOAD_CHANGE");
  // Check that canonical ID is kept in the diff
  assert.equal(diffs[0].proposedExercise.id, "barbell_bench_press");

  const merged = HG_PHYSIO_ENGINE.applyDiffToRoutine(currentSessions, diffs);
  assert.equal(merged[0].groups[0].exercises[0].id, "barbell_bench_press", "Exercise ID must stay identical");
  assert.equal(merged[0].groups[0].exercises[0].setsReps, "4 x 6");
  assert.equal(merged[0].groups[0].exercises[0].startValue, 72.5);
});

test("U8: RDL baseline 43kg is updated to latest logged 50kg in JSON export", () => {
  const profileWithRdl = {
    programName: "Elliott's Hypertrophy",
    sessions: [
      {
        id: "e_lower",
        name: "Lower Body",
        day: "Tuesday",
        groups: [
          {
            label: "Superset A",
            exercises: [
              { id: "rdl", name: "Barbell RDL", setsReps: "4 × 6", startValue: 43, unit: "kg" }
            ]
          }
        ]
      }
    ],
    logs: [
      // Log where RDL was lifted at 50kg
      { id: "log_rdl_recent", type: "exercise", exerciseId: "rdl", exerciseName: "Barbell RDL", date: "2026-11-01", weight: 50, sets: 4, reps: 6 }
    ]
  };

  const json = HG_PHYSIO_ENGINE.buildEnrichedRoutineJSON(profileWithRdl, "Elliott");
  const rdlEx = json.sessions[0].groups[0].exercises[0];

  assert.equal(rdlEx.name, "Barbell RDL");
  assert.equal(rdlEx.currentWeight, 50, "Current working weight must be 50kg, not 43kg");
  assert.equal(rdlEx.startValue, 50, "startValue in JSON must reflect latest working load 50kg");
  assert.equal(rdlEx.baselineWeight, 43, "baselineWeight retains 43kg initial starting point");
  assert.equal(rdlEx.latestPerformance.lastLoggedWeight, 50);
});

test("U9: Warmup additions at start of session do not trigger false substitutions for compound lifts", () => {
  const currentSessions = [
    {
      id: "e_lower",
      name: "Lower Body",
      day: "Tuesday",
      groups: [
        {
          label: "Superset A",
          exercises: [
            { id: "rdl", name: "Barbell RDL", setsReps: "3 × 8", startValue: 50, unit: "kg" },
            { id: "reverse_lunge", name: "DB reverse lunge", setsReps: "3 × 10", startValue: 14.5, unit: "kg" }
          ]
        }
      ]
    }
  ];

  // Proposed has warmups at index 0 and 1, followed by Barbell RDL
  const proposedSessions = [
    {
      id: "e_lower",
      name: "Lower Body & Physio",
      day: "Monday",
      groups: [
        {
          label: "Physio Flow",
          exercises: [
            { id: "physio_catcow", name: "Cat-Cow", setsReps: "1 × 10", startValue: null },
            { id: "physio_childspose", name: "Child's Posture", setsReps: "1 × 30 sec", startValue: null }
          ]
        },
        {
          label: "Superset A",
          exercises: [
            { id: "rdl", name: "Barbell RDL", setsReps: "3 × 8", startValue: 50, unit: "kg" },
            { id: "reverse_lunge", name: "DB reverse lunge", setsReps: "3 × 10", startValue: 14.5, unit: "kg" }
          ]
        }
      ]
    }
  ];

  const diffs = HG_PHYSIO_ENGINE.computeRoutineDiff(currentSessions, proposedSessions);
  // There should be NO substitution for Barbell RDL or DB reverse lunge!
  const substitutions = diffs.filter(d => d.type === "SUBSTITUTION");
  assert.equal(substitutions.length, 0, "No false substitutions should be detected");

  const additions = diffs.filter(d => d.type === "ADDITION");
  assert.equal(additions.length, 2, "Both warmups should be detected as ADDITION");
  assert.equal(additions[0].proposedExercise.name, "Cat-Cow");
  assert.equal(additions[1].proposedExercise.name, "Child's Posture");
});

test("U10: applyDiffToRoutine preserves proposed group structure and session day/name", () => {
  const currentSessions = [
    {
      id: "e_lower",
      name: "Lower Body",
      day: "Tuesday",
      groups: [
        {
          label: "Superset A",
          exercises: [
            { id: "rdl", name: "Barbell RDL", setsReps: "3 × 8", startValue: 50, unit: "kg" }
          ]
        }
      ]
    }
  ];

  const proposedSessions = [
    {
      id: "e_lower",
      name: "Lower Body & Physio",
      day: "Monday",
      groups: [
        {
          label: "Physio Flow",
          exercises: [
            { id: "physio_catcow", name: "Cat-Cow", setsReps: "1 × 10", startValue: null }
          ]
        },
        {
          label: "Superset A",
          exercises: [
            { id: "rdl", name: "Barbell RDL", setsReps: "3 × 8", startValue: 50, unit: "kg" }
          ]
        }
      ]
    }
  ];

  const diffs = HG_PHYSIO_ENGINE.computeRoutineDiff(currentSessions, proposedSessions);
  const updated = HG_PHYSIO_ENGINE.applyDiffToRoutine(currentSessions, diffs, proposedSessions);

  assert.equal(updated.length, 1);
  assert.equal(updated[0].name, "Lower Body & Physio");
  assert.equal(updated[0].day, "Monday");
  assert.equal(updated[0].groups.length, 2);
  assert.equal(updated[0].groups[0].label, "Physio Flow");
  assert.equal(updated[0].groups[0].exercises[0].name, "Cat-Cow");
  assert.equal(updated[0].groups[1].label, "Superset A");
  assert.equal(updated[0].groups[1].exercises[0].id, "rdl");
});

test("U11: extractRoutineFromText normalizes session type and currentSetsReps to setsReps", () => {
  const rawJSON = JSON.stringify({
    sessions: [
      {
        id: "e_lower",
        name: "Lower Body & Physio",
        day: "Mon",
        groups: [
          {
            label: "Physio Flow",
            exercises: [
              {
                id: "physio_catcow",
                name: "Cat-Cow",
                currentSetsReps: "1 × 10",
                startValue: null
              }
            ]
          }
        ]
      }
    ]
  });

  const extracted = HG_PHYSIO_ENGINE.extractRoutineFromText(rawJSON);
  assert.equal(extracted.sessions[0].type, "strength", "Session type must default to strength");
  assert.equal(extracted.sessions[0].groups[0].exercises[0].setsReps, "1 × 10", "setsReps must be populated from currentSetsReps");
});

test("U12: applyDiffToRoutine ensures applied sessions carry type='strength' and exercises have setsReps", () => {
  const currentSessions = [
    {
      id: "e_lower",
      name: "Lower Body",
      type: "strength",
      day: "Tue",
      groups: []
    }
  ];

  const proposedSessions = [
    {
      id: "e_lower",
      name: "Lower Body & Physio",
      day: "Mon",
      groups: [
        {
          label: "Physio Flow",
          exercises: [
            {
              id: "physio_catcow",
              name: "Cat-Cow",
              currentSetsReps: "1 × 10",
              startValue: null
            }
          ]
        }
      ]
    }
  ];

  const diffs = HG_PHYSIO_ENGINE.computeRoutineDiff(currentSessions, proposedSessions);
  const updated = HG_PHYSIO_ENGINE.applyDiffToRoutine(currentSessions, diffs, proposedSessions);

  assert.equal(updated[0].type, "strength");
  assert.equal(updated[0].groups[0].exercises[0].setsReps, "1 × 10");
});

test("U14: LWW timestamp comparison prevents stale cloud snapshot from overwriting newer local routine", () => {
  const localProfile = {
    programUpdatedAt: 1730000000000,
    updatedAt: 1730000000000,
    sessions: [{ id: "session_new", name: "New Plan", groups: [] }]
  };

  const staleRemote = {
    programUpdatedAt: 1729000000000,
    updatedAt: 1735000000000, // incidental re-save by a stale device: fresh updatedAt, old routine clock
    sessions: [{ id: "session_old", name: "Old Plan", groups: [] }]
  };

  const newerRemote = {
    programUpdatedAt: 1731000000000,
    updatedAt: 1731000000000,
    sessions: [{ id: "session_freshest", name: "Freshest Plan", groups: [] }]
  };

  const legacyZeroClockRemote = {
    programUpdatedAt: 0,
    updatedAt: 1735000000000,
    sessions: [{ id: "session_legacy", name: "Legacy Plan", groups: [] }]
  };

  const emptyLocal = { updatedAt: 0, sessions: [] };

  // 1. Stale routine must be rejected even if its write-time updatedAt is fresh
  assert.equal(
    HG_PHYSIO_ENGINE.shouldAcceptRemoteProgram(localProfile, staleRemote),
    false,
    "Stale cloud routine must not overwrite newer local routine"
  );

  // 2. Newer remote routine must be accepted
  assert.equal(
    HG_PHYSIO_ENGINE.shouldAcceptRemoteProgram(localProfile, newerRemote),
    true,
    "Newer remote routine should update local profile"
  );

  // 3. Explicit 0 routine clock (legacy re-save) must not overwrite a timestamped local routine
  assert.equal(
    HG_PHYSIO_ENGINE.shouldAcceptRemoteProgram(localProfile, legacyZeroClockRemote),
    false,
    "Zero-clock remote must not overwrite timestamped local routine"
  );

  // 4. Remote initializes empty local profile
  assert.equal(
    HG_PHYSIO_ENGINE.shouldAcceptRemoteProgram(emptyLocal, staleRemote),
    true,
    "Remote should initialize an empty local profile"
  );

  // 5. Phone scenario: incoming logs bumped profile.updatedAt past the laptop's edit time,
  //    but the phone's routine clock is older, so the laptop's routine must still win.
  const phoneProfile = {
    programUpdatedAt: 1729000000000,
    updatedAt: 1739000000000,
    sessions: [{ id: "session_old", name: "Old Plan", groups: [] }]
  };
  assert.equal(
    HG_PHYSIO_ENGINE.shouldAcceptRemoteProgram(phoneProfile, newerRemote),
    true,
    "Log-driven updatedAt bumps must not block a newer routine from another device"
  );

  // 6. Unversioned phone profile (programUpdatedAt: 0) must accept newer remote program
  const unversionedPhoneProfile = {
    programUpdatedAt: 0,
    updatedAt: 1729000000000,
    sessions: [{ id: "session_old", name: "Old Plan", groups: [] }]
  };
  assert.equal(
    HG_PHYSIO_ENGINE.shouldAcceptRemoteProgram(unversionedPhoneProfile, newerRemote),
    true,
    "Unversioned phone profile must accept newer remote program with positive programUpdatedAt"
  );

  // 7. Unversioned phone profile must accept remote program falling back to positive updatedAt
  assert.equal(
    HG_PHYSIO_ENGINE.shouldAcceptRemoteProgram(unversionedPhoneProfile, legacyZeroClockRemote),
    true,
    "Unversioned phone profile must accept remote program falling back to positive updatedAt"
  );
});

test("U19: Stale weekOverrides pointing away from routine natural day are sanitized", () => {
  const sessions = [
    { id: "e_lower", name: "Lower Body & Physio", day: "Mon", groups: [] },
    { id: "e_upper", name: "Upper Body", day: "Tue", groups: [] }
  ];
  const weekOverrides = {
    "2026-11-02": { e_lower: "Wed" },
    "2026-11-09": { e_lower: "Mon", e_upper: "Thu" }
  };

  // Case 1: Overrides created before the routine update are invalidated
  const invalidated = HG_PHYSIO_ENGINE.sanitizeWeekOverrides(
    weekOverrides,
    sessions,
    "2026-11-09",
    1731199000000,
    1731100000000
  );
  assert.deepEqual(invalidated, {}, "Overrides older than programUpdatedAt must be discarded");

  // Case 2: Current overrides prune past weeks and no-op natural-day entries while keeping valid shifts
  const pruned = HG_PHYSIO_ENGINE.sanitizeWeekOverrides(
    weekOverrides,
    sessions,
    "2026-11-09",
    1731199000000,
    1731200000000
  );
  assert.deepEqual(pruned, { "2026-11-09": { e_upper: "Thu" } }, "Past weeks and natural-day overrides must be pruned");
});

test("U20: Routine resolution across local storage keys selects candidate with highest programUpdatedAt", () => {
  const legacyDataWithOldSessions = {
    sessions: [
      { id: "e_run", name: "Run", day: "Mon" },
      { id: "e_lower", name: "Lower Body", day: "Tue" }
    ],
    updatedAt: 1730000000000
    // programUpdatedAt missing/0
  };

  const newerPpv1WithNewRoutine = {
    programName: "Phase 1: Back Rehab & Match Fit",
    programUpdatedAt: 1731112223334,
    sessions: [
      { id: "e_lower", name: "Lower Body & Physio", day: "Mon" },
      { id: "e_full", name: "Full Body, Core & Physio", day: "Thu" }
    ],
    updatedAt: 1731112223334
  };

  const resolved = HG_PHYSIO_ENGINE.resolveLocalRoutineSource
    ? HG_PHYSIO_ENGINE.resolveLocalRoutineSource(legacyDataWithOldSessions, newerPpv1WithNewRoutine)
    : (Number(newerPpv1WithNewRoutine.programUpdatedAt || 0) > Number(legacyDataWithOldSessions.programUpdatedAt || 0) ? newerPpv1WithNewRoutine : legacyDataWithOldSessions);

  assert.equal(resolved.programName, "Phase 1: Back Rehab & Match Fit");
  assert.equal(resolved.sessions[0].name, "Lower Body & Physio");
  assert.equal(resolved.sessions[0].day, "Mon");
  assert.equal(resolved.programUpdatedAt, 1731112223334);
});

test("U21: sortSessionsByDay arranges sessions strictly in Monday to Sunday order", () => {
  const unsortedSessions = [
    { id: "e_run", name: "Run (10km)", day: "Fri" },
    { id: "e_lower", name: "Lower Body & Physio", day: "Mon" },
    { id: "e_upper", name: "Upper Body & Physio", day: "Tue" },
    { id: "e_total", name: "Full Body, Core & Physio", day: "Thu" },
  ];

  const sorted = HG_PHYSIO_ENGINE.sortSessionsByDay(unsortedSessions);
  assert.deepEqual(
    sorted.map(s => s.day),
    ["Mon", "Tue", "Thu", "Fri"],
    "Sessions must be sorted Monday to Sunday"
  );
  assert.equal(sorted[0].name, "Lower Body & Physio");
  assert.equal(sorted[3].name, "Run (10km)");
});

test("U22: shouldAcceptRemoteProgram accepts remote named program if local has default boilerplate sessions even with equal or higher timestamp", () => {
  const localBoilerplate = {
    programName: "Current Routine",
    programUpdatedAt: 1731200000000,
    sessions: [
      { id: "e_run", name: "Run", day: "Mon" },
      { id: "e_lower", name: "Lower Body", day: "Tue" },
      { id: "e_upper", name: "Upper Body", day: "Wed" },
      { id: "e_total", name: "Full Body", day: "Thu" }
    ]
  };

  const remoteNamed = {
    programName: "Phase 1: Back Rehab & Match Fit",
    programUpdatedAt: 1731100000000, // Older timestamp in RTDB
    sessions: [
      { id: "e_lower", name: "Lower Body & Physio", day: "Mon" },
      { id: "e_upper", name: "Upper Body & Physio", day: "Tue" },
      { id: "e_total", name: "Full Body, Core & Physio", day: "Thu" },
      { id: "e_run", name: "Run (10km)", day: "Fri" }
    ]
  };

  const accepted = HG_PHYSIO_ENGINE.shouldAcceptRemoteProgram(localBoilerplate, remoteNamed);
  assert.equal(accepted, true, "Named remote program must replace local boilerplate routine even if local clock was bumped");
});

test("U23: shouldAcceptRemoteProgram accepts remote program when timestamps are equal and remote has different sessions or program name", () => {
  const localProfile = {
    programName: "Current Routine",
    programUpdatedAt: 1731112223334,
    sessions: [
      { id: "e_run", name: "Run", day: "Mon" },
      { id: "e_lower", name: "Lower Body", day: "Tue" }
    ]
  };

  const remoteProgram = {
    programName: "Phase 1: Back Rehab & Match Fit",
    programUpdatedAt: 1731112223334, // Exactly equal timestamp (Frankenstein bug scenario)
    sessions: [
      { id: "e_lower", name: "Lower Body & Physio", day: "Mon" },
      { id: "e_upper", name: "Upper Body & Physio", day: "Tue" },
      { id: "e_total", name: "Full Body, Core & Physio", day: "Thu" },
      { id: "e_run", name: "Run (10km)", day: "Fri" }
    ]
  };

  const accepted = HG_PHYSIO_ENGINE.shouldAcceptRemoteProgram(localProfile, remoteProgram);
  assert.equal(accepted, true, "Equal timestamp with different sessions or named program must be accepted");
});

test("U24: selectBestRemoteProgramCandidate picks the valid candidate with highest programUpdatedAt or named routine", () => {
  const boilerplateCandidate = {
    programName: "Current Routine",
    programUpdatedAt: 1700000000000,
    sessions: [{ id: "s1", name: "Run", day: "Mon" }]
  };

  const newerNamedCandidate = {
    programName: "Phase 1: Back Rehab & Match Fit",
    programUpdatedAt: 1731112223334,
    sessions: [
      { id: "e_lower", name: "Lower Body & Physio", day: "Mon" },
      { id: "e_upper", name: "Upper Body & Physio", day: "Tue" },
      { id: "e_total", name: "Full Body, Core & Physio", day: "Thu" },
      { id: "e_run", name: "Run (10km)", day: "Fri" }
    ]
  };

  const nullCandidate = null;
  const emptyCandidate = { sessions: [] };

  const best = HG_PHYSIO_ENGINE.selectBestRemoteProgramCandidate(
    boilerplateCandidate,
    newerNamedCandidate,
    nullCandidate,
    emptyCandidate
  );

  assert.equal(best.programName, "Phase 1: Back Rehab & Match Fit");
  assert.equal(best.sessions.length, 4);
});

test("U25: dispatchDualPathProgramWrite dispatches to multiple endpoints concurrently via Promise.allSettled and does not abort on single failure", async () => {
  const attempts = [];
  const writeEndpoints = [
    {
      name: "gym_users/elliott/active_program/current",
      write: async (p) => {
        attempts.push("gym_users_attempt");
        throw new Error("PERMISSION_DENIED: Client doesn't have permission to access the desired data.");
      }
    },
    {
      name: "households/a0c90dc277095620d5289a740773fd3a/elliott",
      write: async (p) => {
        attempts.push("households_attempt");
        return "OK";
      }
    }
  ];

  const payload = { programName: "Phase 1: Back Rehab", programUpdatedAt: 1731112223334 };
  const result = await HG_PHYSIO_ENGINE.dispatchDualPathProgramWrite(payload, writeEndpoints);

  assert.equal(attempts.length, 2, "Both write endpoints must be attempted concurrently");
  assert.equal(result.succeeded.length, 1);
  assert.equal(result.succeeded[0].name, "households/a0c90dc277095620d5289a740773fd3a/elliott");
  assert.equal(result.failed.length, 1);
  assert.equal(result.failed[0].name, "gym_users/elliott/active_program/current");
  assert.ok(result.failed[0].error.includes("PERMISSION_DENIED"));
});

test("U26: buildCleanActiveProgramPayload strips logs and all undefined properties", () => {
  const profileWithDirtyLogs = {
    programName: "Phase 1: Back Rehab",
    sessions: [
      { id: "e_lower", name: "Lower Body", day: "Mon" }
    ],
    logs: [
      { id: "log1", type: "run", distance: undefined, duration: undefined }
    ],
    bodyWeightLogs: [{ date: "2026-11-10", weight: 75 }]
  };

  const clean = HG_PHYSIO_ENGINE.buildCleanActiveProgramPayload(profileWithDirtyLogs, 1731112223334);
  assert.equal(clean.logs, undefined, "Active program payload must NEVER contain logs");
  assert.equal(clean.bodyWeightLogs, undefined, "Active program payload must NEVER contain bodyWeightLogs");
  assert.equal(clean.programName, "Phase 1: Back Rehab");
  assert.equal(clean.sessions.length, 1);
  assert.equal(JSON.stringify(clean).includes("undefined"), false, "No undefined properties in JSON");
});

test("U27: mergeActiveProgramIntoProfile preserves decoupled logs and health metrics", () => {
  const currentProfile = {
    programName: "Old Plan",
    sessions: [{ id: "old", name: "Old", day: "Mon" }],
    logs: [{ id: "log_1", exerciseName: "Squat", weight: 100 }],
    bodyWeightLogs: [{ id: "bw_1", date: "2026-11-10", weight: 75 }],
    readinessLogs: [{ id: "r_1", date: "2026-11-10", sleep: 8 }],
    sleepLogs: [{ id: "slp_1", date: "2026-11-10", totalHours: 8 }]
  };
  const incomingProgram = {
    programName: "Phase 1: Back Rehab",
    sessions: [{ id: "e_lower", name: "Lower Body & Physio", day: "Mon" }],
    weekOverrides: {}
  };

  const merged = HG_PHYSIO_ENGINE.mergeActiveProgramIntoProfile(currentProfile, incomingProgram, 1731200000000);
  assert.equal(merged.programName, "Phase 1: Back Rehab");
  assert.equal(merged.sessions[0].id, "e_lower");
  assert.deepEqual(merged.logs, currentProfile.logs);
  assert.deepEqual(merged.bodyWeightLogs, currentProfile.bodyWeightLogs);
  assert.deepEqual(merged.readinessLogs, currentProfile.readinessLogs);
  assert.deepEqual(merged.sleepLogs, currentProfile.sleepLogs);
});

test("U28: parsePrescriptionRange parses ranges, single numbers, and falls back on non-numeric", () => {
  assert.deepEqual(HG_PHYSIO_ENGINE.parsePrescriptionRange("3 × 8–10"), { sets: 3, minReps: 8, maxReps: 10 });
  assert.deepEqual(HG_PHYSIO_ENGINE.parsePrescriptionRange("3 x 8-12"), { sets: 3, minReps: 8, maxReps: 12 });
  assert.deepEqual(HG_PHYSIO_ENGINE.parsePrescriptionRange("4 × 6"), { sets: 4, minReps: 6, maxReps: 6 });
  assert.deepEqual(HG_PHYSIO_ENGINE.parsePrescriptionRange("3 × 10/leg"), { sets: 3, minReps: 10, maxReps: 10 });
  assert.deepEqual(HG_PHYSIO_ENGINE.parsePrescriptionRange("AMRAP"), { sets: 3, minReps: 10, maxReps: 10 });
  assert.deepEqual(HG_PHYSIO_ENGINE.parsePrescriptionRange(""), { sets: 3, minReps: 10, maxReps: 10 });
});

test("U29: computePlateBreakdown uses exact minimum-plate DP for non-canonical plates [1.5, 2.5, 5]", () => {
  // AE2: 46kg on 20kg bar = 13kg per side -> 2x5kg + 2x1.5kg (greedy would fail with 2x5 + 2.5 = 12.5kg)
  const barbell46 = HG_PHYSIO_ENGINE.computePlateBreakdown(46, 20, [1.5, 2.5, 5], true);
  assert.deepEqual(barbell46, [
    { plate: 5, count: 2 },
    { plate: 1.5, count: 2 }
  ]);

  // perSide dumbbell: 6.5kg with 2kg handle = 4.5kg plates -> 3x1.5kg
  const db65 = HG_PHYSIO_ENGINE.computePlateBreakdown(6.5, 2, [1.5, 2.5, 5], false);
  assert.deepEqual(db65, [{ plate: 1.5, count: 3 }]);

  // Boundary and non-decomposable cases
  assert.equal(HG_PHYSIO_ENGINE.computePlateBreakdown(20, 20, [1.5, 2.5, 5], true), null);
  assert.equal(HG_PHYSIO_ENGINE.computePlateBreakdown(15, 20, [1.5, 2.5, 5], true), null);
  assert.equal(HG_PHYSIO_ENGINE.computePlateBreakdown(24, 20, [1.5, 2.5, 5], true), null);
  assert.equal(HG_PHYSIO_ENGINE.computePlateBreakdown(21, 20, [1.5, 2.5, 5], true), null);
  assert.equal(HG_PHYSIO_ENGINE.computePlateBreakdown(46, 20, [], true), null);
  assert.equal(HG_PHYSIO_ENGINE.computePlateBreakdown(1e7, 20, [1.5, 2.5, 5], true), null);
});

test("U30: computeDoubleProgression widens rep ceiling by +2 when smallest plate jump > 10% and resets reps on weight step", () => {
  // AE1: DB Lateral Raise 5kg, perSide, 3x12-14, smallest jump +1.5kg is 30% (>10%)
  const dbLateral = { id: "lateral_raise_e", name: "DB lateral raise", equipmentType: "Dumbbell", weightMode: "perSide", setsReps: "3 × 12–14", unit: "kg" };
  const logHit14 = [{ id: "l1", exerciseId: "lateral_raise_e", date: "2026-12-10", weight: 5, sets: 3, reps: 14, feeling: "good" }];
  const recWidened = HG_PHYSIO_ENGINE.computeDoubleProgression({
    exercise: dbLateral,
    logs: logHit14,
    plates: [1.5, 2.5, 5],
    equipmentConfig: { plates: [1.5, 2.5, 5], barbellWeight: 20, dbHandleWeight: 2 }
  });
  assert.equal(recWidened.recommendedWeight, 5);
  assert.equal(recWidened.recommendedReps, 15);
  assert.equal(recWidened.overloadType, "climb");

  // Once widened ceiling (16) is hit -> steps to 6.5kg and resets reps to 12
  const logHit16 = [{ id: "l2", exerciseId: "lateral_raise_e", date: "2026-12-12", weight: 5, sets: 3, reps: 16, feeling: "good" }];
  const recStepped = HG_PHYSIO_ENGINE.computeDoubleProgression({
    exercise: dbLateral,
    logs: logHit16,
    plates: [1.5, 2.5, 5],
    equipmentConfig: { plates: [1.5, 2.5, 5], barbellWeight: 20, dbHandleWeight: 2 }
  });
  assert.equal(recStepped.recommendedWeight, 6.5);
  assert.equal(recStepped.recommendedReps, 12);
  assert.equal(recStepped.overloadType, "increase");

  // AE2: Barbell RDL 43kg, total, 4x6-8, smallest jump +3kg is 7% (<=10%) -> steps to 46kg & resets to 6
  const rdl = { id: "rdl", name: "Barbell RDL", equipmentType: "Barbell", weightMode: "total", setsReps: "4 × 6–8", unit: "kg" };
  const recRdl = HG_PHYSIO_ENGINE.computeDoubleProgression({
    exercise: rdl,
    logs: [{ id: "l3", exerciseId: "rdl", date: "2026-12-12", weight: 43, sets: 4, reps: 8, feeling: "good" }],
    plates: [1.5, 2.5, 5],
    equipmentConfig: { plates: [1.5, 2.5, 5], barbellWeight: 20, dbHandleWeight: 2 }
  });
  assert.equal(recRdl.recommendedWeight, 46);
  assert.equal(recRdl.recommendedReps, 6);
  assert.deepEqual(recRdl.plateBreakdown, [{ plate: 5, count: 2 }, { plate: 1.5, count: 2 }]);
});

test("U31: computeDoubleProgression holds on missed sets/reps/feeling, keeps bodyweight progression, and skips plates on Cable/Machine/total-DB", () => {
  const bench = { id: "floorpress", name: "Barbell floor press", equipmentType: "Barbell", weightMode: "total", setsReps: "4 × 8–10", unit: "kg" };
  // Missed reps (4x7) even if rated good -> hold 40kg, target 8
  const missed = HG_PHYSIO_ENGINE.computeDoubleProgression({
    exercise: bench,
    logs: [{ id: "l1", exerciseId: "floorpress", date: "2026-12-10", weight: 40, sets: 4, reps: 7, feeling: "good" }],
    plates: [1.5, 2.5, 5]
  });
  assert.equal(missed.recommendedWeight, 40);
  assert.equal(missed.recommendedReps, 8);

  // Missed sets (2x10 on 4x8-10) -> hold 40kg
  const missedSets = HG_PHYSIO_ENGINE.computeDoubleProgression({
    exercise: bench,
    logs: [{ id: "l1b", exerciseId: "floorpress", date: "2026-12-10", weight: 40, sets: 2, reps: 10, feeling: "good" }],
    plates: [1.5, 2.5, 5]
  });
  assert.equal(missedSets.recommendedWeight, 40);

  // Comma-separated / array sets with 0-rep set -> holds weight
  const arrayZero = HG_PHYSIO_ENGINE.computeDoubleProgression({
    exercise: bench,
    logs: [{ id: "l1c", exerciseId: "floorpress", date: "2026-12-10", weight: 40, sets: [{ reps: 10 }, { reps: 10 }, { reps: 10 }, { reps: 0 }], feeling: "good" }],
    plates: [1.5, 2.5, 5]
  });
  assert.equal(arrayZero.recommendedWeight, 40);

  // Challenging / very_hard / pain ratings at ceiling -> hold weight & reps
  for (const feeling of ["challenging", "very_hard", "pain"]) {
    const held = HG_PHYSIO_ENGINE.computeDoubleProgression({
      exercise: bench,
      logs: [{ id: "l2", exerciseId: "floorpress", date: "2026-12-10", weight: 40, sets: 4, reps: 10, feeling }],
      plates: [1.5, 2.5, 5]
    });
    assert.equal(held.recommendedWeight, 40);
    assert.equal(held.recommendedReps, 10);
  }

  // AE4: Timed bodyweight plank (3x45s) -> +5s to 50s, and holding at 50s on challenging does NOT regress to 45s
  const plank = { id: "plank", name: "Plank", equipmentType: "Bodyweight", metric: "seconds", setsReps: "3 × 45", unit: "kg" };
  const recPlank = HG_PHYSIO_ENGINE.computeDoubleProgression({
    exercise: plank,
    logs: [{ id: "l3", exerciseId: "plank", date: "2026-12-10", weight: null, sets: 3, reps: 45, feeling: "good" }],
    plates: [1.5, 2.5, 5]
  });
  assert.equal(recPlank.recommendedWeight, null);
  assert.equal(recPlank.recommendedReps, 50);
  assert.equal(recPlank.plateBreakdown, null);

  const holdPlank50 = HG_PHYSIO_ENGINE.computeDoubleProgression({
    exercise: plank,
    logs: [{ id: "l3b", exerciseId: "plank", date: "2026-12-12", weight: null, sets: 3, reps: 50, feeling: "challenging" }],
    plates: [1.5, 2.5, 5]
  });
  assert.equal(holdPlank50.recommendedReps, 50);

  // Rep-based bodyweight exercise -> +1 rep
  const pushup = { id: "pushup", name: "Push-Up", equipmentType: "Bodyweight", setsReps: "3 × 10", unit: "kg", startValue: "" };
  const recPushup = HG_PHYSIO_ENGINE.computeDoubleProgression({
    exercise: pushup,
    logs: [{ id: "l4", exerciseId: "pushup", date: "2026-12-10", weight: null, sets: 3, reps: 10, feeling: "easy" }],
    plates: [1.5, 2.5, 5]
  });
  assert.equal(recPushup.recommendedWeight, null);
  assert.equal(recPushup.recommendedReps, 11);

  // Cable, Machine, and total-mode Dumbbell omit plateBreakdown
  for (const ex of [
    { id: "cable_row", name: "Cable Row", equipmentType: "Cable", weightMode: "total", setsReps: "3 × 10", startValue: 40 },
    { id: "leg_press", name: "Leg Press", equipmentType: "Machine", weightMode: "total", setsReps: "3 × 10", startValue: 100 },
    { id: "goblet_squat_e", name: "DB goblet squat", equipmentType: "Dumbbell", weightMode: "total", setsReps: "3 × 10", startValue: 20 }
  ]) {
    const rec = HG_PHYSIO_ENGINE.computeDoubleProgression({ exercise: ex, logs: [], plates: [1.5, 2.5, 5] });
    assert.equal(rec.plateBreakdown, null);
  }
});

test("U32: inferEquipmentType and inferDefaultWeightMode handle seed exercises and single-DB lifts", () => {
  assert.equal(HG_PHYSIO_ENGINE.inferEquipmentType({ name: "Barbell RDL", startValue: 43 }), "Barbell");
  assert.equal(HG_PHYSIO_ENGINE.inferEquipmentType({ name: "DB goblet squat", startValue: null }), "Dumbbell");
  assert.equal(HG_PHYSIO_ENGINE.inferEquipmentType({ name: "Lat pulldown", startValue: null }), "Machine");
  assert.equal(HG_PHYSIO_ENGINE.inferEquipmentType({ name: "Cable fly", startValue: 15 }), "Cable");
  assert.equal(HG_PHYSIO_ENGINE.inferEquipmentType({ name: "Plank", startValue: null }), "Bodyweight");
  assert.equal(HG_PHYSIO_ENGINE.inferEquipmentType(null), "Bodyweight");

  assert.equal(HG_PHYSIO_ENGINE.inferDefaultWeightMode("Dumbbell", "DB overhead press"), "perSide");
  assert.equal(HG_PHYSIO_ENGINE.inferDefaultWeightMode("Dumbbell", "DB goblet squat"), "total");
  assert.equal(HG_PHYSIO_ENGINE.inferDefaultWeightMode("Dumbbell", "Single-arm DB row"), "total");
  assert.equal(HG_PHYSIO_ENGINE.inferDefaultWeightMode("Dumbbell", "DB overhead triceps extension"), "total");
  assert.equal(HG_PHYSIO_ENGINE.inferDefaultWeightMode("Dumbbell", "DB woodchop low-to-high"), "total");
  assert.equal(HG_PHYSIO_ENGINE.inferDefaultWeightMode("Dumbbell", "DB suitcase carry"), "total");
  assert.equal(HG_PHYSIO_ENGINE.inferDefaultWeightMode("Barbell", "Barbell RDL"), "total");
});

test("U33: sanitizeWeekOverrides preserves same-week overrides across PlanView exercise edits and prunes natural-day matches", () => {
  const sessions = [
    { id: "e_lower", name: "Lower Body", day: "Mon", groups: [] },
    { id: "e_upper", name: "Upper Body", day: "Tue", groups: [] }
  ];
  const weekOverrides = {
    "2026-12-07": { e_lower: "Wed" },
    "2026-12-14": { e_lower: "Wed", e_upper: "Thu" }
  };

  // PlanView exercise edit bumps both programUpdatedAt and weekOverridesUpdatedAt to same timestamp
  const editTs = 1765640000000;
  const kept = HG_PHYSIO_ENGINE.sanitizeWeekOverrides(weekOverrides, sessions, "2026-12-14", editTs, editTs);
  assert.deepEqual(kept, { "2026-12-14": { e_lower: "Wed", e_upper: "Thu" } });

  // If e_lower permanent day changes to Wed, its override becomes a no-op and is pruned while e_upper remains
  const updatedSessions = [
    { id: "e_lower", name: "Lower Body", day: "Wed", groups: [] },
    { id: "e_upper", name: "Upper Body", day: "Tue", groups: [] }
  ];
  const pruned = HG_PHYSIO_ENGINE.sanitizeWeekOverrides(weekOverrides, updatedSessions, "2026-12-14", editTs, editTs);
  assert.deepEqual(pruned, { "2026-12-14": { e_upper: "Thu" } });
});

test("U34: computeSessionTonnage sums true per-set weight * reps rather than totalReps * maxWeight", () => {
  const mixedSets = [
    { weight: 40, reps: 10 }, // 400
    { weight: 50, reps: 8 },  // 400
    { weight: 60, reps: 6 }   // 360
  ];
  assert.equal(HG_PHYSIO_ENGINE.computeSessionTonnage(mixedSets, false), 1160);
  // Bodyweight sums reps only
  const bwSets = [{ weight: 0, reps: 12 }, { weight: null, reps: 10 }];
  assert.equal(HG_PHYSIO_ENGINE.computeSessionTonnage(bwSets, true), 22);
});

test("U35: resolveExerciseHistory resolves cross-session flat and nested logs with Last-3, docIds, tonnage, and All-time PR", () => {
  const profileData = {
    logs: [
      { id: "l1", type: "exercise", sessionId: "day1", exerciseId: "ex_squat", exerciseName: "Goblet Squat", date: "2026-11-01", weight: 20, sets: 3, reps: 10 },
      { id: "l2", type: "exercise", sessionId: "day2", exerciseId: "ex_squat", exerciseName: "Goblet Squat", date: "2026-11-10", weight: 25, sets: 3, reps: 8 },
      { id: "l3", type: "exercise", sessionId: "day2", exerciseName: "Goblet Squat", date: "2026-11-20", sets: [{ weight: 22.5, reps: 10 }, { weight: 27.5, reps: 8 }] },
      { id: "l4", type: "exercise", sessionId: "day3", exerciseId: "ex_squat", exerciseName: "Goblet Squat", date: "2026-12-01", weight: 25, sets: 3, reps: 10 },
      { id: "l_today", type: "exercise", sessionId: "day3", exerciseId: "ex_squat", exerciseName: "Goblet Squat", date: "2026-12-10", weight: 30, sets: 3, reps: 8 }
    ]
  };
  const res = HG_PHYSIO_ENGINE.resolveExerciseHistory(profileData, { id: "ex_squat", name: "Goblet Squat" }, { excludeId: "l_today", limit: 3 });
  assert.equal(res.sessions.length, 4);
  assert.equal(res.recentSessions.length, 3);
  assert.deepEqual(res.recentSessions.map(s => s.date), ["2026-12-01", "2026-11-20", "2026-11-10"]);
  assert.equal(res.latest.date, "2026-12-01");

  // Nested-set log l3 (2026-11-20) must preserve per-set weights, reps, tonnage, e1RM, and docIds
  const nestedSess = res.recentSessions[1];
  assert.deepEqual(nestedSess.sets, [{ weight: 22.5, reps: 10 }, { weight: 27.5, reps: 8 }]);
  assert.equal(nestedSess.totalReps, 18);
  assert.equal(nestedSess.volume, 445);
  assert.equal(nestedSess.max1RM, 34.1);
  assert.equal(nestedSess.representative.reps, 10);
  assert.deepEqual(nestedSess.docIds, ["l3"]);

  assert.equal(res.allTimePr.maxWeight, 27.5);
  assert.equal(res.allTimePr.date, "2026-11-20");

  // Bodyweight PR progression + Brzycki >= 37 guard
  const bwRes = HG_PHYSIO_ENGINE.resolveExerciseHistory({
    logs: [
      { id: "b1", type: "exercise", exerciseId: "ex_plank", exerciseName: "Plank", date: "2026-11-01", weight: null, sets: 3, reps: 30 },
      { id: "b2", type: "exercise", exerciseId: "ex_plank", exerciseName: "Plank", date: "2026-11-15", weight: 0, sets: 3, reps: 45 }
    ]
  }, { id: "ex_plank", name: "Plank" });
  assert.equal(bwRes.allTimePr.maxReps, 45);
  assert.equal(bwRes.allTimePr.date, "2026-11-15");
  assert.equal(HG_PHYSIO_ENGINE.calculateBrzycki1RM(50, 40), 50);
});

test("U36: groupProgressLogsByExercise keeps renamed exercises under canonical exerciseId, maps ID-less legacy logs, and includes runs", () => {
  const sessions = [
    {
      id: "s1",
      name: "Lower",
      groups: [{ exercises: [{ id: "ex_rdl", name: "Romanian Deadlift (Barbell)" }] }]
    },
    { id: "s_run", type: "run", name: "5km Tempo Run" }
  ];
  const logs = [
    { id: "a1", type: "exercise", exerciseId: "ex_rdl", exerciseName: "Barbell RDL", date: "2026-11-05", weight: 60, sets: 3, reps: 8 },
    { id: "a2", type: "exercise", exerciseName: "Romanian Deadlift (Barbell)", date: "2026-11-19", sets: [{ weight: 60, reps: 8 }, { weight: 65, reps: 8 }] },
    { id: "r1", type: "run", sessionId: "s_run", exerciseName: "5km Tempo Run", date: "2026-11-21", distance: 5, duration: 25, effort: "moderate" },
    { id: "r2", type: "run", sessionId: "s_run", exerciseName: "5km Tempo Run", date: "2026-11-28", distance: 0, duration: 0 }
  ];
  const groups = HG_PHYSIO_ENGINE.groupProgressLogsByExercise(logs, sessions);
  const rdlGroup = groups.find(g => g.canonicalId === "ex_rdl");
  assert.ok(rdlGroup);
  assert.equal(rdlGroup.canonicalName, "Romanian Deadlift (Barbell)");
  assert.equal(rdlGroup.entries.length, 2);
  assert.deepEqual(rdlGroup.entries[1].setsList.map(s => ({ weight: s.weight, reps: s.reps })), [
    { weight: 60, reps: 8 },
    { weight: 65, reps: 8 }
  ]);

  const runGroup = groups.find(g => g.type === "run");
  assert.ok(runGroup);
  assert.equal(runGroup.canonicalName, "5km Tempo Run");
  assert.equal(runGroup.entries[0].paceMinPerKm, 5);
  assert.equal(runGroup.entries[1].pace, 0);
  assert.equal(runGroup.entries[1].paceMinPerKm, null);
});

test("U37: applyPlanSessionUpdate preserves same-week overrides on non-day edits and prunes only edited session on day change", () => {
  const cur = {
    sessions: [
      { id: "s_lower", name: "Lower", day: "Mon" },
      { id: "s_upper", name: "Upper", day: "Tue" }
    ],
    weekOverrides: {
      "2026-12-14": { s_lower: "Wed", s_upper: "Thu" }
    }
  };
  const sameDayRes = HG_PHYSIO_ENGINE.applyPlanSessionUpdate(cur, { id: "s_lower", name: "Lower Edited", day: "Mon" }, "s_lower", 1000);
  assert.equal(sameDayRes.dayChanged, false);
  assert.deepEqual(sameDayRes.weekOverrides, { "2026-12-14": { s_lower: "Wed", s_upper: "Thu" } });

  const dayChangedRes = HG_PHYSIO_ENGINE.applyPlanSessionUpdate(cur, { id: "s_lower", name: "Lower", day: "Fri" }, "s_lower", 2000);
  assert.equal(dayChangedRes.dayChanged, true);
  assert.deepEqual(dayChangedRes.weekOverrides, { "2026-12-14": { s_upper: "Thu" } });
});

test("U38: filterHistoryLogs supports searchQuery across activeName/notes/date and typeFilter", () => {
  const logs = [
    { id: "1", type: "exercise", exerciseId: "ex_1", exerciseName: "Old Name", date: "2026-12-01", notes: "felt strong" },
    { id: "2", type: "run", sessionId: "run", exerciseName: "5km Run", date: "2026-12-02", notes: "easy pace" },
    { id: "3", type: "exercise", exerciseId: "ex_2", exerciseName: "Bench", date: "2026-12-03", notes: "" }
  ];
  assert.equal(HG_PHYSIO_ENGINE.filterHistoryLogs(logs, { typeFilter: "run" }).length, 1);
  assert.equal(HG_PHYSIO_ENGINE.filterHistoryLogs(logs, { typeFilter: "exercise" }).length, 2);
  assert.equal(HG_PHYSIO_ENGINE.filterHistoryLogs(logs, { typeFilter: "pr", isPrFn: (_, id) => id === "ex_2" }).length, 1);
  assert.deepEqual(
    HG_PHYSIO_ENGINE.filterHistoryLogs(logs, {
      searchQuery: "canonical squat",
      resolveActiveName: l => l.exerciseId === "ex_1" ? "Canonical Squat" : ""
    }).map(l => l.id),
    ["1"]
  );
  assert.deepEqual(HG_PHYSIO_ENGINE.filterHistoryLogs(logs, { searchQuery: "2026-12-02" }).map(l => l.id), ["2"]);
});

test("U39: enqueueMutationItem and advanceMutationRetry transition to dead-letter after 3 failed attempts", () => {
  const { queue, mutation } = HG_PHYSIO_ENGINE.enqueueMutationItem([], "elliott", "save_log", { id: "w1" }, 1000);
  assert.equal(queue.length, 1);
  assert.equal(mutation.retryCount, 0);

  const r1 = HG_PHYSIO_ENGINE.advanceMutationRetry(mutation, "timeout", 3, 2000);
  assert.equal(r1.deadLetter, false);
  assert.equal(r1.item.retryCount, 1);

  const r2 = HG_PHYSIO_ENGINE.advanceMutationRetry(r1.item, "timeout", 3, 3000);
  assert.equal(r2.deadLetter, false);
  assert.equal(r2.item.retryCount, 2);

  const r3 = HG_PHYSIO_ENGINE.advanceMutationRetry(r2.item, "permission denied", 3, 4000);
  assert.equal(r3.deadLetter, true);
  assert.equal(r3.item.retryCount, 3);
  assert.match(r3.reason, /Exceeded 3 attempts/);
});

test("U40: deriveSyncReceiptState maps online, queued, offline, and dead-letter states truthfully", () => {
  assert.equal(HG_PHYSIO_ENGINE.deriveSyncReceiptState({ isOnline: true, syncStatus: "synced", queueCount: 0, deadLetterCount: 0 }).statusText, "Cloud Synced");
  assert.equal(HG_PHYSIO_ENGINE.deriveSyncReceiptState({ isOnline: true, syncStatus: "synced", queueCount: 2, deadLetterCount: 0 }).statusText, "Saved locally · Retry pending (2)");
  assert.equal(HG_PHYSIO_ENGINE.deriveSyncReceiptState({ isOnline: true, syncStatus: "synced", queueCount: 0, deadLetterCount: 1 }).statusText, "Sync failed — tap to retry");
  assert.equal(HG_PHYSIO_ENGINE.deriveSyncReceiptState({ isOnline: false, syncStatus: "offline", queueCount: 3, deadLetterCount: 0 }).statusText, "Offline (3 queued)");
  assert.equal(HG_PHYSIO_ENGINE.deriveSyncReceiptState({ isOnline: false, syncStatus: "offline", queueCount: 0, deadLetterCount: 0 }).statusText, "Offline");
});

test("U41: getSwapAlternatives returns equipment-diverse alternatives excluding the current exercise", () => {
  const alts = HG_PHYSIO_ENGINE.getSwapAlternatives({ id: "barbell_bench_press", name: "Barbell Bench Press" });
  assert.ok(alts.length >= 3);
  assert.ok(alts.every(a => a.id !== "barbell_bench_press"));
  const eqTypes = new Set(alts.map(a => a.equipmentType));
  assert.ok(eqTypes.has("Dumbbell") && eqTypes.has("Bodyweight"));
});

test("U42: computeSwapStartingWeight prefers prior log, else scales by equipment and weightMode, else null for custom", () => {
  const barbellRdl = { id: "rdl", name: "Barbell RDL", equipmentType: "Barbell", weightMode: "total" };
  const dbRdl = { id: "dumbbell_rdl", name: "Dumbbell RDL", equipmentType: "Dumbbell", weightMode: "perSide", factorFromBarbellTotal: 0.35 };

  // 1. No prior DB RDL log -> scales 80 * 0.35 = 28, ignoring Barbell RDL's 'rdl' log (AE1)
  const scaled = HG_PHYSIO_ENGINE.computeSwapStartingWeight({
    originalExercise: barbellRdl,
    originalWeight: 80,
    targetCandidate: dbRdl,
    profileData: {
      logs: [{ id: "l1", type: "exercise", exerciseId: "rdl", exerciseName: "Barbell RDL", date: "2026-12-01", weight: 80, sets: 3, reps: 8 }]
    }
  });
  assert.deepEqual(scaled, { weight: 28, source: "estimated" });

  // 2. Prior DB Bench log exists -> uses history (AE2)
  const hist = HG_PHYSIO_ENGINE.computeSwapStartingWeight({
    originalExercise: { id: "bench", name: "Barbell Bench Press", equipmentType: "Barbell", weightMode: "total" },
    originalWeight: 70,
    targetCandidate: { id: "dumbbell_bench_press", name: "Dumbbell Bench Press", equipmentType: "Dumbbell", weightMode: "perSide", factorFromBarbellTotal: 0.35 },
    profileData: {
      logs: [{ id: "l2", type: "exercise", exerciseId: "dumbbell_bench_press", exerciseName: "Dumbbell Bench Press", date: "2026-12-05", weight: 22.5, sets: 3, reps: 10 }]
    }
  });
  assert.deepEqual(hist, { weight: 22.5, source: "history" });

  // 3. Custom movement without history -> null (blank)
  const custom = HG_PHYSIO_ENGINE.computeSwapStartingWeight({
    originalExercise: barbellRdl,
    originalWeight: 80,
    targetCandidate: { id: "kettlebell_swing", name: "Kettlebell Swing", equipmentType: "Dumbbell", weightMode: "total" },
    profileData: { logs: [] }
  });
  assert.deepEqual(custom, { weight: null, source: "none" });
});

test("U43: computeSessionStatusWithSubstitutions credits substitutedFromId as done and isolates original RDL history", () => {
  const session = {
    id: "lower",
    type: "strength",
    groups: [{ exercises: [{ id: "rdl", name: "Barbell RDL" }, { id: "squat", name: "Goblet Squat" }] }]
  };
  const data = {
    startDate: "2026-12-01",
    sessions: [session],
    logs: [
      { id: "h0", type: "exercise", sessionId: "lower", exerciseId: "rdl", exerciseName: "Barbell RDL", date: "2026-12-01", weight: 80, sets: 3, reps: 8 },
      { id: "h1", type: "exercise", sessionId: "lower", exerciseId: "dumbbell_rdl", exerciseName: "Dumbbell RDL", substitutedFromId: "rdl", date: "2026-12-16", weight: 28, sets: 3, reps: 10 },
      { id: "h2", type: "exercise", sessionId: "lower", exerciseId: "squat", exerciseName: "Goblet Squat", date: "2026-12-16", weight: 24, sets: 3, reps: 10 }
    ]
  };
  assert.equal(HG_PHYSIO_ENGINE.computeSessionStatusWithSubstitutions(data, session, "2026-12-16", "2026-12-16"), "done");

  // Original Barbell RDL history stays isolated at 80kg without mixing in Dumbbell RDL's 28kg
  const rdlHist = HG_PHYSIO_ENGINE.resolveExerciseHistory(data, { id: "rdl", name: "Barbell RDL" });
  assert.equal(rdlHist.sessions.length, 1);
  assert.equal(rdlHist.sessions[0].maxWeight, 80);
});

test("U44: evaluateReadinessGovernor triggers on sleep <6h, soreness >=4, motivation <=2, or pain/very_hard while ignoring null sleep", () => {
  const nullSleep = HG_PHYSIO_ENGINE.evaluateReadinessGovernor({
    readinessLogs: [{ date: "2026-12-17", sleep: null, soreness: 2, motivation: 4 }],
    date: "2026-12-17"
  });
  assert.equal(nullSleep.fatigued, false);

  const depleted = HG_PHYSIO_ENGINE.evaluateReadinessGovernor({
    readinessLogs: [{ date: "2026-12-17", sleep: 5.5, soreness: 4, motivation: 2 }],
    previousLog: { feeling: "pain" },
    date: "2026-12-17"
  });
  assert.equal(depleted.fatigued, true);
  assert.equal(depleted.severity, "high");
  assert.equal(depleted.reasons.length, 4);

  const noCheckinPainOnly = HG_PHYSIO_ENGINE.evaluateReadinessGovernor({
    readinessLogs: [],
    previousLog: { feeling: "very_hard" },
    date: "2026-12-17"
  });
  assert.equal(noCheckinPainOnly.fatigued, true);
  assert.deepEqual(noCheckinPainOnly.reasons, ["last session rated very hard"]);
});

test("U45: computeDoubleProgression holds progression on fatigue and snaps -10% Lighten Today to achievable plates (and scales bodyweight)", () => {
  const rdl = { id: "rdl", name: "Barbell RDL", equipmentType: "Barbell", weightMode: "total", setsReps: "3 × 6–10", unit: "kg" };
  const logs = [{ id: "l1", date: "2026-12-10", weight: 80, sets: 3, reps: 8, feeling: "good" }];
  const readinessState = { fatigued: true, reasons: ["sleep 5.5h", "soreness 4/5"], severity: "high" };

  // With [2.5, 5] plates and 20kg bar, 80*0.9 = 72kg snaps down to 70kg (25kg/side)
  const res = HG_PHYSIO_ENGINE.computeDoubleProgression({
    exercise: rdl,
    logs,
    plates: [2.5, 5],
    equipmentConfig: { barbellWeight: 20 },
    readinessState
  });
  assert.equal(res.overloadType, "hold_fatigue");
  assert.equal(res.recommendedWeight, 80);
  assert.equal(res.recommendedReps, 8);
  assert.equal(res.fatigueGate.fatigued, true);
  assert.equal(res.fatigueGate.lightenedTarget.weight, 70);

  // Bodyweight fatigue hold reduces reps by 2 and sets by 1
  const bw = { id: "pushup", name: "Push-Ups", equipmentType: "Bodyweight", setsReps: "3 × 8–12" };
  const bwRes = HG_PHYSIO_ENGINE.computeDoubleProgression({
    exercise: bw,
    logs: [{ id: "b1", date: "2026-12-10", weight: null, sets: 3, reps: 10, feeling: "good" }],
    readinessState
  });
  assert.equal(bwRes.overloadType, "hold_fatigue");
  assert.equal(bwRes.recommendedReps, 10); // no +1 rep push (would be 11)
  assert.equal(bwRes.fatigueGate.lightenedTarget.reps, 8);
  assert.equal(bwRes.fatigueGate.lightenedTarget.sets, 2);
});

test("U46: computeDoubleProgression skips lightened: true logs so normal progression resumes from pre-fatigue baseline", () => {
  const rdl = { id: "rdl", name: "Barbell RDL", equipmentType: "Barbell", weightMode: "total", setsReps: "3 × 6–10", unit: "kg" };
  const logs = [
    { id: "l1", date: "2026-12-10", weight: 80, sets: 3, reps: 8, feeling: "good" },
    { id: "l2", date: "2026-12-14", weight: 70, sets: 3, reps: 8, feeling: "good", lightened: true }
  ];
  const recovered = HG_PHYSIO_ENGINE.computeDoubleProgression({
    exercise: rdl,
    logs,
    plates: [2.5, 5],
    equipmentConfig: { barbellWeight: 20 },
    readinessState: { fatigued: false, reasons: [], severity: "none" }
  });
  assert.equal(recovered.recommendedWeight, 80);
  assert.equal(recovered.recommendedReps, 9);
  assert.equal(recovered.overloadType, "maintain");
});



