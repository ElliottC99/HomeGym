// Physio & AI Routine Exchange Engine
// Pure functional core for prompt serialization, tolerant JSON extraction,
// structural diffing, and program version milestones.

export const HG_PHYSIO_ENGINE = {
  DEFAULT_EQUIPMENT: [
    "Power Rack with safety spotter arms",
    "Olympic Barbell (20kg)",
    "Bumper Plates (up to 140kg total)",
    "Adjustable Bench (incline/flat)",
    "Adjustable Dumbbells (5kg to 32kg pairs)",
    "Pull-up bar & dip station",
    "Resistance bands (light, medium, heavy)"
  ],

  /**
   * Safe string slugifier for canonical exercise & session IDs.
   */
  slugify(text) {
    return (text || "")
      .toString()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "");
  },

  /**
   * Normalize an exercise name or ID for fuzzy matching across legacy log formats.
   */
  normalizeName(text) {
    if (!text) return "";
    return String(text)
      .toLowerCase()
      .replace(/[^a-z0-9]/g, "")
      .trim();
  },

  /**
   * Flatten and normalize all logs across legacy session logs, array sets, and flat logs.
   */
  flattenAllLogs(rawLogs) {
    if (!Array.isArray(rawLogs)) return [];
    const flat = [];

    rawLogs.forEach(entry => {
      if (!entry) return;
      if (entry.type === "run" || entry.sessionId === "run") return;

      const date = entry.date || (entry.timestamp ? new Date(entry.timestamp).toISOString().slice(0, 10) : "");
      const timestamp = entry.timestamp || (date ? new Date(date).getTime() : 0);

      function extractSetsAndWeight(item) {
        let maxWeight = 0;
        let setsCount = 1;
        let repsDesc = "";
        let setsArray = null;

        if (Array.isArray(item.sets) && item.sets.length > 0) {
          setsCount = item.sets.length;
          setsArray = item.sets.map(s => {
            const rNum = Number(s?.reps);
            const wNum = Number(s?.weight);
            const w = (!Number.isNaN(wNum) && wNum > 0 && s?.weight !== null && s?.weight !== "") ? wNum : 0;
            const r = (!Number.isNaN(rNum) && rNum > 0) ? rNum : 0;
            return {
              weight: w,
              reps: r,
              rpe: s?.rpe != null ? s.rpe : (item.rpe ?? null)
            };
          });
          const weights = setsArray.map(s => s.weight).filter(w => w > 0);
          if (weights.length > 0) maxWeight = Math.max(...weights);
          const reps = item.sets.map(s => s?.reps).filter(r => r != null);
          repsDesc = reps.join(", ");
        } else {
          setsCount = item.sets != null && !isNaN(Number(item.sets)) ? Number(item.sets) : 1;
          repsDesc = item.reps != null ? String(item.reps) : "";
          const w = Number(item.weight);
          if (!isNaN(w) && w > 0) maxWeight = w;
        }

        if (maxWeight === 0 && item.weight != null) {
          const w = Number(item.weight);
          if (!isNaN(w) && w > 0) maxWeight = w;
        }

        return { setsCount, repsDesc, maxWeight, setsArray };
      }

      const parentSourceId = entry.id != null ? String(entry.id) : null;

      // Check for legacy session-level logs containing an exercises array
      if (Array.isArray(entry.exercises) && entry.exercises.length > 0) {
        entry.exercises.forEach(subEx => {
          if (!subEx) return;
          const { setsCount, repsDesc, maxWeight, setsArray } = extractSetsAndWeight(subEx);
          const explicitId = subEx.exerciseId || subEx.liftId || "";
          flat.push({
            id: subEx.id || entry.id,
            sourceId: parentSourceId || (subEx.id != null ? String(subEx.id) : null),
            date,
            timestamp,
            exerciseId: explicitId || subEx.id || "",
            hasExplicitExerciseId: Boolean(explicitId),
            exerciseName: subEx.exerciseName || subEx.name || "",
            weight: maxWeight > 0 ? maxWeight : (subEx.weight != null ? Number(subEx.weight) : null),
            sets: setsCount,
            setsArray,
            reps: repsDesc || (subEx.reps != null ? String(subEx.reps) : ""),
            rpe: subEx.rpe != null ? subEx.rpe : entry.rpe,
            feeling: subEx.feeling || entry.feeling,
            notes: subEx.notes || subEx.note || entry.notes || ""
          });
        });
      } else {
        // Flat exercise log
        const { setsCount, repsDesc, maxWeight, setsArray } = extractSetsAndWeight(entry);
        const explicitId = entry.exerciseId || entry.liftId || "";
        flat.push({
          id: entry.id,
          sourceId: parentSourceId,
          date,
          timestamp,
          exerciseId: explicitId || entry.id || "",
          hasExplicitExerciseId: Boolean(explicitId),
          exerciseName: entry.exerciseName || entry.name || "",
          weight: maxWeight > 0 ? maxWeight : (entry.weight != null ? Number(entry.weight) : null),
          sets: setsCount,
          setsArray,
          reps: repsDesc || (entry.reps != null ? String(entry.reps) : ""),
          rpe: entry.rpe,
          feeling: entry.feeling,
          notes: entry.notes || entry.note || ""
        });
      }
    });

    return flat;
  },

  /**
   * Determine whether a log entry corresponds to a target exercise ID or name.
   */
  matchesExercise(log, targetId, targetName) {
    const normTargetName = this.normalizeName(targetName);
    const normTargetId = this.normalizeName(targetId);

    const logExId = String(log.exerciseId || "").trim().toLowerCase();
    const logExName = String(log.exerciseName || "").trim().toLowerCase();
    const normLogName = this.normalizeName(logExName);
    const normLogId = this.normalizeName(logExId);

    // 1. Exact ID match (e.g. "rdl" === "rdl")
    if (targetId && logExId === targetId.toLowerCase()) return true;

    // 2. Exact or normalized name match (e.g. "Barbell RDL" matches "Barbell RDL")
    if (normTargetName && normLogName === normTargetName) return true;

    // 3. Normalized ID matches normalized Name (e.g. id "barbell_rdl" matches name "Barbell RDL")
    if (normTargetId && (normLogName === normTargetId || normLogId === normTargetId)) return true;
    if (normTargetName && (normLogId === normTargetName || normLogName === normTargetName)) return true;

    // If both target and log carry distinct explicit exerciseIds, never cross-match via substring heuristics
    if (targetId && log.hasExplicitExerciseId && logExId && logExId !== targetId.toLowerCase()) {
      return false;
    }

    // 4. Substring / acronym heuristics for common gym shorthands:
    // "rdl" matches "barbellrdl", "barbell_rdl"
    if (normTargetId && normLogId && (normTargetId.includes(normLogId) || normLogId.includes(normTargetId))) {
      if (normLogId.length >= 3 && normTargetId.length >= 3) return true;
    }
    if (normTargetName && normLogId && (normTargetName.includes(normLogId) || normLogId.includes(normTargetName))) {
      if (normLogId.length >= 3 && normTargetName.length >= 3) return true;
    }

    return false;
  },

  getExerciseLatestStats(profileData, exerciseId, exerciseName, preFlattenedLogs = null) {
    const flattenedLogs = Array.isArray(preFlattenedLogs)
      ? preFlattenedLogs
      : this.flattenAllLogs(Array.isArray(profileData?.logs) ? profileData.logs : []);
    if (flattenedLogs.length === 0) return null;

    const matchedLogs = flattenedLogs.filter(log => this.matchesExercise(log, exerciseId, exerciseName));
    if (matchedLogs.length === 0) return null;

    matchedLogs.sort((a, b) => {
      const dateA = a.date || "";
      const dateB = b.date || "";
      if (dateA !== dateB) return dateB.localeCompare(dateA);
      return (b.timestamp || 0) - (a.timestamp || 0);
    });

    const latest = matchedLogs[0];
    let maxWeight = 0;
    matchedLogs.forEach(l => {
      const w = Number(l.weight);
      if (!isNaN(w) && w > maxWeight) maxWeight = w;
    });

    const weightVal = latest.weight != null && !isNaN(Number(latest.weight)) ? Number(latest.weight) : null;
    const setsCount = latest.sets || 1;
    const repsDesc = latest.reps || "";
    const weightStr = weightVal != null && weightVal > 0 ? ` @ ${weightVal}kg` : " (Bodyweight)";

    return {
      lastLoggedDate: latest.date || null,
      lastLoggedWeight: weightVal,
      lastLoggedSets: setsCount,
      lastLoggedReps: repsDesc || null,
      lastLoggedRpe: latest.rpe ?? null,
      lastLoggedFeeling: latest.feeling || null,
      maxHistoricalWeight: maxWeight > 0 ? maxWeight : null,
      summary: `${setsCount} × ${repsDesc || "reps"}${weightStr} (${latest.date || "recent"})`
    };
  },

  _coerceArray(val) {
    if (Array.isArray(val)) return val;
    if (val && typeof val === "object") {
      return Object.keys(val).sort((a, b) => Number(a) - Number(b)).map(k => val[k]);
    }
    return [];
  },

  _normalizeExerciseFields(ex) {
    return {
      ...ex,
      setsReps: ex.setsReps || ex.currentSetsReps || (ex.sets && ex.reps ? `${ex.sets} × ${ex.reps}` : "3 × 10"),
      startValue: ex.startValue != null ? ex.startValue : (ex.currentWeight != null ? ex.currentWeight : null)
    };
  },

  _enrichExercise(ex, profileData, preFlattenedLogs) {
    const exId = ex.id || this.slugify(ex.name);
    const stats = this.getExerciseLatestStats(profileData, exId, ex.name, preFlattenedLogs);
    const baselineWeight = ex.startValue != null && !isNaN(Number(ex.startValue)) ? Number(ex.startValue) : null;
    const activeWeight = (stats?.lastLoggedWeight != null && stats.lastLoggedWeight > 0)
      ? stats.lastLoggedWeight
      : baselineWeight;
    const activeSetsReps = (stats?.lastLoggedSets && stats?.lastLoggedReps)
      ? `${stats.lastLoggedSets} × ${stats.lastLoggedReps}`
      : (ex.setsReps || "3 × 8–10");

    return {
      id: exId,
      name: ex.name,
      equipmentType: ex.equipmentType || "barbell",
      currentWeight: activeWeight,
      currentSetsReps: activeSetsReps,
      startValue: activeWeight,
      baselineWeight,
      unit: ex.unit || "kg",
      restNote: ex.restNote || "90s",
      note: ex.note || "",
      latestPerformance: stats
    };
  },

  buildEnrichedRoutineJSON(profileData, athleteName = "Elliott") {
    const sessions = Array.isArray(profileData?.sessions)
      ? profileData.sessions
      : (Array.isArray(profileData?.active_program?.sessions) ? profileData.active_program.sessions : []);
    const equipment = (Array.isArray(profileData?.equipment) && profileData.equipment.length > 0)
      ? profileData.equipment
      : this.DEFAULT_EQUIPMENT;
    const programName = profileData?.programName || profileData?.active_program?.name || "Active Training Routine";
    const preFlattenedLogs = this.flattenAllLogs(Array.isArray(profileData?.logs) ? profileData.logs : []);

    const enrichedSessions = sessions.map((session, sIdx) => {
      const sessionId = session.id || this.slugify(session.name) || `session_${sIdx + 1}`;
      const sessionName = session.name || `Session ${sIdx + 1}`;
      const day = session.day || "";

      let groups = [];
      if (Array.isArray(session.groups) && session.groups.length > 0) {
        groups = session.groups.map(group => ({
          label: group.label || "Main Exercises",
          type: group.type || "straight",
          exercises: (Array.isArray(group.exercises) ? group.exercises : []).map(ex =>
            this._enrichExercise(ex, profileData, preFlattenedLogs)
          )
        }));
      } else if (Array.isArray(session.exercises)) {
        groups = [{
          label: "Main Exercises",
          type: "straight",
          exercises: session.exercises.map(ex => this._enrichExercise(ex, profileData, preFlattenedLogs))
        }];
      }

      return { id: sessionId, name: sessionName, day, groups };
    });

    return {
      schema: "homegym-routine-v1",
      athlete: athleteName,
      programName,
      exportedAt: new Date().toISOString(),
      equipment,
      sessions: enrichedSessions
    };
  },

  /**
   * Build a rich, clinical prompt bundle for external AI assistants.
   */
  buildClinicalPrompt(profileData, athleteName = "Elliott", physioNotes = "") {
    const enriched = this.buildEnrichedRoutineJSON(profileData, athleteName);
    const dateStr = enriched.exportedAt.slice(0, 10);
    const sessions = enriched.sessions;
    const splitName = enriched.programName;

    let markdown = `# Clinical Workout Routine Consultation\n\n`;
    markdown += `**Athlete:** ${athleteName}\n`;
    markdown += `**Date:** ${dateStr}\n`;
    markdown += `**Active Program:** ${splitName} (${sessions.length} training days)\n\n`;

    if (physioNotes && physioNotes.trim()) {
      markdown += `## Physiotherapist Guidance & Clinical Directives\n`;
      markdown += `${physioNotes.trim()}\n\n`;
    }

    markdown += `## Available Equipment\n`;
    enriched.equipment.forEach(item => {
      markdown += `- ${item}\n`;
    });
    if (!profileData?.equipment || profileData.equipment.length === 0) {
      markdown += `*(Standard Home Gym Profile)*\n`;
    }
    markdown += `\n`;

    markdown += `## Current Active Routine Schedule & Baseline Loads\n\n`;
    sessions.forEach((session, sIdx) => {
      const sessionTitle = session.name || `Session ${sIdx + 1}`;
      const day = session.day ? ` (${session.day})` : "";
      markdown += `### ${sessionTitle}${day}\n`;

      session.groups.forEach(group => {
        if (group.label) markdown += `*${group.label}:*\n`;
        group.exercises.forEach(ex => {
          const load = ex.currentWeight ? ` @ ${ex.currentWeight}${ex.unit || "kg"}` : "";
          const sr = ex.currentSetsReps ? ` (${ex.currentSetsReps}${load})` : "";
          const note = ex.note ? ` — Note: ${ex.note}` : "";
          const stats = ex.latestPerformance;
          const baselineNote = (ex.baselineWeight && ex.currentWeight && ex.baselineWeight !== ex.currentWeight) ? ` | Initial Baseline: ${ex.baselineWeight}kg` : "";
          const statsStr = stats ? `\n    - Latest Logged: ${stats.summary}${stats.maxHistoricalWeight ? ` | PR Max: ${stats.maxHistoricalWeight}kg` : ""}${baselineNote}` : "";
          markdown += `- **${ex.name}**${sr} [id: \`${ex.id}\`]${note}${statsStr}\n`;
        });
      });
      markdown += `\n`;
    });

    markdown += `## Instructions for AI Assistant\n`;
    markdown += `1. **PRESERVE EXERCISE IDs (MANDATORY)**: Every exercise in this program has a unique, permanent identifier (e.g. "id": "bench" or "id": "barbell_bench_press"). When adjusting sets, reps, load, rest times, or tempo cues for an existing exercise, you MUST preserve its exact \`id\`. DO NOT change, rename, or omit existing exercise IDs. HomeGym uses this exact ID to link historical workout logs, progression graphs, and personal records.\n`;
    markdown += `2. **SUBSTITUTIONS & NEW EXERCISES**: Only generate a new snake_case \`id\` (e.g. "id": "goblet_squat") when clinically substituting an exercise or adding a brand new movement.\n`;
    markdown += `3. **Clinical Reasoning:** Explain the clinical rationale for any recommended exercise substitutions, loading reductions, or volume tweaks based on the physiotherapist guidance above.\n`;
    markdown += `4. **Equipment Check:** Ensure all recommended exercises strictly use the athlete's available equipment listed above.\n`;
    markdown += `5. **Output Format:** You MUST end your response with a single valid \`\`\`json code block containing the complete updated 'sessions' array matching HomeGym's structure:\n\n`;

    markdown += `\`\`\`json\n`;
    markdown += JSON.stringify({ programName: `${splitName} (Adapted)`, sessions: enriched.sessions }, null, 2);
    markdown += `\n\`\`\`\n`;

    return markdown;
  },

  /**
   * Tolerantly extract workout routine JSON from AI chat text or markdown.
   */
  extractRoutineFromText(rawText) {
    if (!rawText || typeof rawText !== "string") {
      throw new Error("No input text provided to parse.");
    }

    let jsonString = null;

    // Pass 1: Look for ```json ... ``` or ``` ... ``` code fence
    const fenceMatch = rawText.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
    if (fenceMatch && fenceMatch[1]) {
      jsonString = fenceMatch[1].trim();
    } else {
      // Pass 2: Look for balanced outer braces containing "sessions"
      const firstBrace = rawText.indexOf("{");
      const lastBrace = rawText.lastIndexOf("}");
      if (firstBrace !== -1 && lastBrace > firstBrace) {
        const candidate = rawText.slice(firstBrace, lastBrace + 1).trim();
        if (candidate.includes('"sessions"') || candidate.includes("'sessions'")) {
          jsonString = candidate;
        }
      }
    }

    if (!jsonString) {
      // Pass 3: Check if raw text is bare JSON
      const trimmed = rawText.trim();
      if ((trimmed.startsWith("{") && trimmed.endsWith("}")) || (trimmed.startsWith("[") && trimmed.endsWith("]"))) {
        jsonString = trimmed;
      }
    }

    if (!jsonString) {
      throw new Error("No valid workout routine JSON found in the provided text. Ensure the AI provided a ```json code block with a 'sessions' array.");
    }

    let parsed;
    try {
      parsed = JSON.parse(jsonString);
    } catch (e) {
      throw new Error("Found JSON block, but failed to parse it: " + e.message);
    }

    // Normalize: if parsed is array of sessions directly, wrap it
    if (Array.isArray(parsed)) {
      parsed = { sessions: parsed };
    }

    if (!parsed || !Array.isArray(parsed.sessions)) {
      throw new Error("Invalid routine schema: parsed JSON must contain a 'sessions' array.");
    }

    // Defensive normalization: ensure session type and exercise setsReps / startValue are populated
    parsed.sessions = parsed.sessions.map(s => {
      const type = s.type || (s.targetKm ? "run" : "strength");
      const groups = Array.isArray(s.groups) ? s.groups.map(g => ({
        ...g,
        exercises: Array.isArray(g.exercises) ? g.exercises.map(ex => ({
          ...ex,
          setsReps: ex.setsReps || ex.currentSetsReps || (ex.sets && ex.reps ? `${ex.sets} × ${ex.reps}` : "3 × 10"),
          startValue: ex.startValue != null ? ex.startValue : (ex.currentWeight != null ? ex.currentWeight : null)
        })) : []
      })) : [];
      return {
        ...s,
        type,
        groups
      };
    });

    return parsed;
  },

  _findMatchingCurrentSession(currentSessions, propSession) {
    return currentSessions.find(s =>
      (s.id && s.id === propSession.id) ||
      (s.day && propSession.day && s.day.toLowerCase() === propSession.day.toLowerCase()) ||
      (s.name && propSession.name && s.name.toLowerCase() === propSession.name.toLowerCase())
    );
  },

  _matchProposedExercise(propEx, currById, currByName) {
    if (propEx.id && currById.has(String(propEx.id))) {
      return currById.get(String(propEx.id));
    }
    const propNameNorm = (propEx.name || "").trim().toLowerCase();
    const match = currByName.get(propNameNorm) || null;
    if (match?.id && (!propEx.id || propEx.id !== match.id)) {
      propEx.id = match.id;
    }
    return match;
  },

  computeRoutineDiff(currentSessions = [], proposedSessions = []) {
    const diffs = [];
    let diffCounter = 1;

    for (const propSession of proposedSessions) {
      const currSession = this._findMatchingCurrentSession(currentSessions, propSession);
      const sessionName = propSession.name || currSession?.name || "Training Session";
      const sessionId = propSession.id || currSession?.id || `sess_${diffCounter}`;

      const currExercises = this._extractExercisesFromSession(currSession);
      const propExercises = this._extractExercisesFromSession(propSession);

      const currById = new Map();
      const currByName = new Map();
      currExercises.forEach(ex => {
        if (ex.id) currById.set(String(ex.id), ex);
        if (ex.name) currByName.set(ex.name.trim().toLowerCase(), ex);
      });

      const matchedCurrIds = new Set();

      for (const propEx of propExercises) {
        const match = this._matchProposedExercise(propEx, currById, currByName);
        if (!match) {
          diffs.push({
            id: `diff_${diffCounter++}`,
            sessionId,
            sessionName,
            type: "ADDITION",
            approved: true,
            proposedExercise: propEx,
            clinicalReason: propEx.note || "New exercise added to routine"
          });
          continue;
        }

        matchedCurrIds.add(match.id || match.name);
        const propNameNorm = (propEx.name || "").trim().toLowerCase();
        const matchNameNorm = (match.name || "").trim().toLowerCase();

        if (matchNameNorm !== propNameNorm) {
          diffs.push({
            id: `diff_${diffCounter++}`,
            sessionId,
            sessionName,
            type: "SUBSTITUTION",
            approved: true,
            originalExercise: match,
            proposedExercise: propEx,
            clinicalReason: propEx.note || "Exercise swapped for clinical adaptation"
          });
          continue;
        }

        const propSr = propEx.setsReps || propEx.currentSetsReps;
        const matchSr = match.setsReps || match.currentSetsReps;
        const loadChanged = Number(match.startValue) !== Number(propEx.startValue) && propEx.startValue != null;
        const srChanged = matchSr !== propSr && propSr != null;
        if (loadChanged || srChanged) {
          diffs.push({
            id: `diff_${diffCounter++}`,
            sessionId,
            sessionName,
            type: "LOAD_CHANGE",
            approved: true,
            originalExercise: match,
            proposedExercise: propEx,
            clinicalReason: propEx.note || "Sets/reps or target working weight adjusted"
          });
        }
      }

      for (const currEx of currExercises) {
        if (!matchedCurrIds.has(currEx.id || currEx.name)) {
          diffs.push({
            id: `diff_${diffCounter++}`,
            sessionId,
            sessionName,
            type: "REMOVAL",
            approved: true,
            originalExercise: currEx,
            clinicalReason: "Exercise omitted in proposed routine"
          });
        }
      }
    }

    return diffs;
  },

  /**
   * Helper to extract a flat list of exercises from a session structure.
   */
  _extractExercisesFromSession(session) {
    if (!session) return [];
    if (Array.isArray(session.exercises)) return session.exercises;
    const list = [];
    if (Array.isArray(session.groups)) {
      session.groups.forEach(g => {
        if (Array.isArray(g.exercises)) {
          g.exercises.forEach(e => list.push(e));
        }
      });
    }
    return list;
  },

  _resolveProposalExercise(ex, sId, unapprovedAdditions, unapprovedSubstitutions, unapprovedLoadChanges) {
    const exIdKey = ex.id ? `${sId}::${ex.id}` : null;
    const exNameKey = ex.name ? `${sId}::${ex.name.trim().toLowerCase()}` : null;

    if ((exIdKey && unapprovedAdditions.has(exIdKey)) || (exNameKey && unapprovedAdditions.has(exNameKey))) {
      return null;
    }
    const sub = (exIdKey && unapprovedSubstitutions.get(exIdKey)) || (exNameKey && unapprovedSubstitutions.get(exNameKey));
    if (sub) return JSON.parse(JSON.stringify(sub));

    const orig = (exIdKey && unapprovedLoadChanges.get(exIdKey)) || (exNameKey && unapprovedLoadChanges.get(exNameKey));
    if (orig) {
      return {
        ...ex,
        startValue: orig.startValue,
        setsReps: orig.setsReps || orig.currentSetsReps || ex.setsReps
      };
    }
    return JSON.parse(JSON.stringify(ex));
  },

  _applyProposalToSessions(currentSessions, diffItems, proposedSessions) {
    const unapprovedAdditions = new Set();
    const unapprovedSubstitutions = new Map();
    const unapprovedLoadChanges = new Map();
    const unapprovedRemovals = [];

    for (const d of diffItems) {
      if (d.approved) continue;
      const sId = d.sessionId;
      const pKey = d.proposedExercise ? (d.proposedExercise.id || (d.proposedExercise.name || "").trim().toLowerCase()) : null;
      if (d.type === "ADDITION" && pKey) unapprovedAdditions.add(`${sId}::${pKey}`);
      else if (d.type === "SUBSTITUTION" && pKey && d.originalExercise) unapprovedSubstitutions.set(`${sId}::${pKey}`, d.originalExercise);
      else if (d.type === "LOAD_CHANGE" && pKey && d.originalExercise) unapprovedLoadChanges.set(`${sId}::${pKey}`, d.originalExercise);
      else if (d.type === "REMOVAL" && d.originalExercise) unapprovedRemovals.push({ sessionId: sId, origEx: d.originalExercise });
    }

    const nextSessions = proposedSessions.map(propSess => {
      const sId = propSess.id;
      const currSess = currentSessions.find(cs => cs.id === sId) || {};
      const groups = (propSess.groups || [])
        .map(group => ({
          ...group,
          exercises: (group.exercises || [])
            .map(ex => this._resolveProposalExercise(ex, sId, unapprovedAdditions, unapprovedSubstitutions, unapprovedLoadChanges))
            .filter(Boolean)
        }))
        .filter(g => g.exercises.length > 0);

      const sessionRemovals = unapprovedRemovals.filter(r => r.sessionId === sId);
      if (sessionRemovals.length > 0) {
        if (groups.length === 0) groups.push({ label: "Restored Exercises", exercises: [] });
        sessionRemovals.forEach(r => groups[groups.length - 1].exercises.push(JSON.parse(JSON.stringify(r.origEx))));
      }

      const normalizedGroups = groups.map(g => ({
        ...g,
        exercises: (g.exercises || []).map(ex => this._normalizeExerciseFields(ex))
      }));

      return {
        ...currSess,
        ...propSess,
        id: sId,
        type: propSess.type || currSess.type || (propSess.targetKm ? "run" : "strength"),
        name: propSess.name || currSess.name,
        day: propSess.day || currSess.day,
        groups: normalizedGroups
      };
    });

    return this.sortSessionsByDay(nextSessions);
  },

  applyDiffToRoutine(currentSessions = [], diffItems = [], proposedSessions = null) {
    if (!Array.isArray(currentSessions)) return [];
    if (!Array.isArray(diffItems)) return currentSessions;
    if (Array.isArray(proposedSessions) && proposedSessions.length > 0) {
      return this._applyProposalToSessions(currentSessions, diffItems, proposedSessions);
    }

    const nextSessions = JSON.parse(JSON.stringify(currentSessions));
    const approvedDiffs = (diffItems || []).filter(d => d.approved);

    approvedDiffs.forEach(diff => {
      const session = nextSessions.find(s => s.id === diff.sessionId || s.name === diff.sessionName);
      if (!session) return;

      const groups = Array.isArray(session.groups) ? session.groups : [];

      if (diff.type === "SUBSTITUTION" || diff.type === "LOAD_CHANGE") {
        const origNameNorm = (diff.originalExercise?.name || "").trim().toLowerCase();
        const origId = diff.originalExercise?.id;

        groups.forEach(g => {
          if (!Array.isArray(g.exercises)) return;
          g.exercises = g.exercises.map(ex => {
            const isMatch = (origId && ex.id === origId) || ((ex.name || "").trim().toLowerCase() === origNameNorm);
            if (!isMatch) return ex;
            const targetId = diff.type === "SUBSTITUTION"
              ? (diff.proposedExercise?.id || this.slugify(diff.proposedExercise?.name) || `ex_${Date.now()}`)
              : (ex.id || diff.proposedExercise?.id || `ex_${Date.now()}`);
            const mergedSetsReps = diff.proposedExercise?.setsReps || diff.proposedExercise?.currentSetsReps || ex.setsReps;
            const mergedStartValue = diff.proposedExercise?.startValue != null ? diff.proposedExercise.startValue : (diff.proposedExercise?.currentWeight != null ? diff.proposedExercise.currentWeight : ex.startValue);
            return {
              ...ex,
              ...diff.proposedExercise,
              setsReps: mergedSetsReps,
              startValue: mergedStartValue,
              id: targetId
            };
          });
        });
      } else if (diff.type === "ADDITION") {
        if (groups.length === 0) {
          groups.push({ label: "Main Exercises", exercises: [] });
          session.groups = groups;
        }
        const targetGroup = groups[0];
        if (!Array.isArray(targetGroup.exercises)) targetGroup.exercises = [];
        targetGroup.exercises.push({
          ...diff.proposedExercise,
          setsReps: diff.proposedExercise?.setsReps || diff.proposedExercise?.currentSetsReps || "3 × 10",
          startValue: diff.proposedExercise?.startValue != null ? diff.proposedExercise.startValue : (diff.proposedExercise?.currentWeight != null ? diff.proposedExercise.currentWeight : null),
          id: diff.proposedExercise?.id || `ex_${Date.now()}`
        });
      } else if (diff.type === "REMOVAL") {
        const origNameNorm = (diff.originalExercise?.name || "").trim().toLowerCase();
        const origId = diff.originalExercise?.id;
        groups.forEach(g => {
          if (!Array.isArray(g.exercises)) return;
          g.exercises = g.exercises.filter(ex => {
            const isMatch = (origId && ex.id === origId) || ((ex.name || "").trim().toLowerCase() === origNameNorm);
            return !isMatch;
          });
        });
      }
    });

    return this.sortSessionsByDay(nextSessions);
  },

  /**
   * Create an immutable snapshot of a program milestone.
   */
  createMilestoneSnapshot(profileData, label = "Routine Milestone", createdBy = "elliott") {
    const timestamp = Date.now();
    return {
      id: `ms_${timestamp}`,
      label: label.trim() || `Milestone ${new Date().toISOString().slice(0, 10)}`,
      createdAt: timestamp,
      createdBy,
      programName: profileData?.programName || "Active Routine",
      sessions: JSON.parse(JSON.stringify(profileData?.sessions || []))
    };
  },

  /**
   * Restore sessions from a milestone snapshot.
   */
  restoreFromMilestoneSnapshot(snapshot) {
    if (!snapshot || !Array.isArray(snapshot.sessions)) {
      throw new Error("Invalid milestone snapshot: missing sessions array.");
    }
    return JSON.parse(JSON.stringify(snapshot.sessions));
  },

  sortSessionsByDay(sessions) {
    if (!Array.isArray(sessions)) return [];
    const DAY_ORDER = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 };
    return [...sessions].sort((a, b) => {
      const dayA = DAY_ORDER[a?.day] || 99;
      const dayB = DAY_ORDER[b?.day] || 99;
      if (dayA !== dayB) return dayA - dayB;
      return (a?.name || "").localeCompare(b?.name || "");
    });
  },

  /**
   * Determines whether an incoming remote program snapshot should replace the local profile.
   * Routine-specific LWW (Last-Write-Wins): remote must have a newer programUpdatedAt.
   * If local has only the default boilerplate routine and remote is a named clinical/physio routine,
   * remote takes precedence even if local clock was bumped by routine-unaware health updates.
   */
  shouldAcceptRemoteProgram(localProfile, remoteProgram) {
    if (!remoteProgram || typeof remoteProgram !== "object") return false;
    const remoteSessions = remoteProgram.sessions;
    const hasRemoteSessions = (Array.isArray(remoteSessions) && remoteSessions.length > 0) ||
      (remoteSessions && typeof remoteSessions === "object" && Object.keys(remoteSessions).length > 0);
    if (!hasRemoteSessions) return false;

    // If local has no sessions or no profile, remote always initializes it
    const localSessions = localProfile?.sessions;
    const hasLocalSessions = Array.isArray(localSessions) && localSessions.length > 0;
    if (!hasLocalSessions) return true;

    // Local uses the routine-specific clock only: profile.updatedAt is bumped by
    // log/health updates and must not make a stale routine look newer.
    const localTime = Number(localProfile?.programUpdatedAt || 0);

    // Remote routine timestamp: prefer positive programUpdatedAt (> 0).
    const remoteProgTime = Number(remoteProgram?.programUpdatedAt || 0);
    const remoteTime = remoteProgTime > 0
      ? remoteProgTime
      : (localTime === 0 ? Number(remoteProgram?.updatedAt || 0) : 0);

    const isLocalDefaultBoilerplate = !localProfile?.programName ||
      localProfile.programName === "Current Routine" ||
      localProfile.programName === "Active Routine" ||
      (Array.isArray(localSessions) && localSessions.every(s => ["e_run", "e_lower", "e_upper", "e_total"].includes(s.id)));

    const isRemoteNamedCustom = Boolean(remoteProgram.programName &&
      remoteProgram.programName !== "Current Routine" &&
      remoteProgram.programName !== "Active Routine");

    // If local is default boilerplate and remote is a named routine, remote MUST win
    if (isLocalDefaultBoilerplate && isRemoteNamedCustom) {
      return true;
    }

    // If both have timestamps:
    if (remoteTime > 0 && localTime > 0) {
      if (remoteTime > localTime) return true;
      if (remoteTime === localTime) {
        // If timestamps are equal, check if remote carries a named routine or different sessions
        if (isRemoteNamedCustom && (!localProfile.programName || remoteProgram.programName !== localProfile.programName)) {
          return true;
        }
        const rList = Array.isArray(remoteSessions) ? remoteSessions : Object.values(remoteSessions);
        const remoteIds = rList.map(s => `${s.id}_${s.day}`).join(",");
        const localIds = localSessions.map(s => `${s.id}_${s.day}`).join(",");
        if (remoteIds !== localIds) return true;
      }
      return false;
    }
    // If local has no routine timestamp (e.g. unversioned local routine on phone), accept remote:
    if (remoteTime > 0 && localTime === 0) {
      return true;
    }
    // If remote has no timestamp but local does, local is newer:
    if (localTime > 0 && remoteTime === 0) {
      return false;
    }
    // Fallback: keep local if neither has timestamp
    return false;
  },

  normalizeRemoteProgram(remote) {
    if (!remote || typeof remote !== "object") return remote;
    const cleanSessions = this._coerceArray(remote.sessions).filter(Boolean).map(s => ({
      ...s,
      type: s.type || (s.targetKm ? "run" : "strength"),
      groups: this._coerceArray(s.groups).filter(Boolean).map(g => ({
        ...g,
        exercises: this._coerceArray(g.exercises).filter(Boolean).map(ex => this._normalizeExerciseFields(ex))
      }))
    }));

    return {
      ...remote,
      name: remote.name || remote.programName || "Active Routine",
      programName: remote.name || remote.programName || "Active Routine",
      sessions: this.sortSessionsByDay(cleanSessions),
      // If remote has no weekOverrides (e.g. stripped as empty object by RTDB), default to empty object
      weekOverrides: (remote.weekOverrides && typeof remote.weekOverrides === "object") ? remote.weekOverrides : {}
    };
  },

  /**
   * Sanitize weekOverrides against the current routine sessions and date.
   * Prunes past weeks and discards overrides that were created on a previous routine version.
   */
  sanitizeWeekOverrides(weekOverrides, sessions = [], currentMonday = null, programUpdatedAt = 0, weekOverridesUpdatedAt = 0) {
    if (!weekOverrides || typeof weekOverrides !== "object") return {};
    // If the routine was updated and overrides do not have a timestamp newer than the routine,
    // they belong to an older routine and must be discarded.
    if (Number(programUpdatedAt || 0) > 0 && Number(weekOverridesUpdatedAt || 0) < Number(programUpdatedAt || 0)) {
      return {};
    }
    const sanitized = {};
    const sessionMap = new Map((sessions || []).map(s => [s.id, s.day]));

    Object.keys(weekOverrides).forEach(weekKey => {
      if (currentMonday && weekKey < currentMonday) return;
      const weekObj = weekOverrides[weekKey];
      if (!weekObj || typeof weekObj !== "object") return;

      const cleanWeek = {};
      Object.keys(weekObj).forEach(sessId => {
        const targetDay = weekObj[sessId];
        const naturalDay = sessionMap.get(sessId);
        if (naturalDay && targetDay && targetDay !== naturalDay) {
          cleanWeek[sessId] = targetDay;
        }
      });
      if (Object.keys(cleanWeek).length > 0) {
        sanitized[weekKey] = cleanWeek;
      }
    });
    return sanitized;
  },

  /**
   * Resolves the primary local routine source among available local storage candidates
   * (e.g. plateplan_v1_elliott, plateplan_v1, data:elliott).
   * Picks the candidate with the highest programUpdatedAt (> 0).
   * Never splices stale sessions from one store with a newer timestamp from another store.
   */
  resolveLocalRoutineSource(...candidates) {
    let best = null;
    let bestTime = -1;
    for (const c of candidates) {
      if (!c || typeof c !== "object") continue;
      const time = Number(c.programUpdatedAt || 0);
      const hasSessions = Array.isArray(c.sessions) && c.sessions.length > 0;
      if (hasSessions && time > bestTime) {
        best = c;
        bestTime = time;
      }
    }
    if (!best) {
      for (const c of candidates) {
        if (c && typeof c === "object" && Array.isArray(c.sessions) && c.sessions.length > 0) {
          return c;
        }
      }
    }
    return best || {};
  },

  /**
   * Selects the best candidate program across multiple cloud endpoints (e.g. gym_users vs households).
   * Prioritizes non-empty sessions, named routines over boilerplate, and higher programUpdatedAt.
   */
  selectBestRemoteProgramCandidate(...candidates) {
    const valid = candidates.filter(c => c && typeof c === "object" && Array.isArray(c.sessions) && c.sessions.length > 0);
    if (!valid.length) return null;

    let best = valid[0];
    for (let i = 1; i < valid.length; i++) {
      const candidate = valid[i];
      if (this.shouldAcceptRemoteProgram(best, candidate)) {
        best = candidate;
      }
    }
    return best;
  },

  /**
   * Dispatches dual-path cloud writes concurrently via Promise.allSettled.
   * Guarantees that a rejection on one endpoint (e.g. gym_users PERMISSION_DENIED) does not abort
   * writes to other endpoints (e.g. households).
   *
   * @param {Object} payload The sanitized routine payload to write.
   * @param {Array<{ name: string, write: (payload: Object) => Promise<any> }>} endpoints
   * @returns {Promise<{ succeeded: Array<{ name: string, value: any }>, failed: Array<{ name: string, error: string }>, allFailed: boolean }>}
   */
  async dispatchDualPathProgramWrite(payload, endpoints) {
    if (!Array.isArray(endpoints) || endpoints.length === 0) {
      return { succeeded: [], failed: [], allFailed: true };
    }

    const settled = await Promise.allSettled(
      endpoints.map(ep => ep.write(payload))
    );

    const succeeded = [];
    const failed = [];

    settled.forEach((res, idx) => {
      const epName = endpoints[idx]?.name || `endpoint_${idx}`;
      if (res.status === "fulfilled") {
        succeeded.push({ name: epName, value: res.value });
      } else {
        const errMsg = res.reason?.message || String(res.reason || "Unknown error");
        failed.push({ name: epName, error: errMsg });
      }
    });

    return {
      succeeded,
      failed,
      allFailed: succeeded.length === 0
    };
  },

  buildCleanActiveProgramPayload(programData, timestamp = Date.now()) {
    if (!programData || typeof programData !== "object") return null;
    const cleanSessions = this._coerceArray(programData.sessions).filter(Boolean).map(s => ({
      ...s,
      type: s.type || (s.targetKm ? "run" : "strength"),
      groups: this._coerceArray(s.groups).filter(Boolean).map(g => ({
        ...g,
        exercises: this._coerceArray(g.exercises).filter(Boolean).map(ex => this._normalizeExerciseFields(ex))
      }))
    }));

    const raw = {
      programId: programData.programId || "current",
      name: programData.programName || programData.name || "Active Routine",
      programName: programData.programName || programData.name || "Active Routine",
      startDate: programData.startDate || "",
      goals: programData.goals || "",
      resumeNote: programData.resumeNote || "",
      sessions: this.sortSessionsByDay ? this.sortSessionsByDay(cleanSessions) : cleanSessions,
      weekOverrides: programData.weekOverrides || {},
      equipment: programData.equipment || null,
      programUpdatedAt: Number(programData.programUpdatedAt || 0) > 0 ? Number(programData.programUpdatedAt) : timestamp,
      updatedAt: timestamp
    };

    return JSON.parse(JSON.stringify(raw));
  },

  mergeActiveProgramIntoProfile(currentProfile, normalizedProgram, programTime) {
    const base = currentProfile && typeof currentProfile === "object" ? currentProfile : {};
    const prog = normalizedProgram && typeof normalizedProgram === "object" ? normalizedProgram : {};
    const resolvedTime = Number(programTime || prog.programUpdatedAt || prog.updatedAt || Date.now());
    return {
      ...base,
      programName: prog.programName || prog.name || base.programName,
      startDate: prog.startDate || base.startDate,
      goals: prog.goals || base.goals,
      resumeNote: prog.resumeNote || base.resumeNote,
      sessions: prog.sessions,
      weekOverrides: prog.weekOverrides || {},
      weekOverridesUpdatedAt: Number(prog.weekOverridesUpdatedAt || resolvedTime),
      equipment: prog.equipment || base.equipment,
      logs: Array.isArray(base.logs) ? base.logs : [],
      bodyWeightLogs: Array.isArray(base.bodyWeightLogs) ? base.bodyWeightLogs : [],
      readinessLogs: Array.isArray(base.readinessLogs) ? base.readinessLogs : [],
      sleepLogs: Array.isArray(base.sleepLogs) ? base.sleepLogs : [],
      programUpdatedAt: resolvedTime,
      updatedAt: Math.max(Number(base.updatedAt || 0), resolvedTime)
    };
  },

  inferEquipmentType(exercise) {
    if (exercise?.equipmentType) return exercise.equipmentType;
    const n = String(exercise?.name || "").toLowerCase();
    if (/\b(barbell|bb)\b/.test(n)) return "Barbell";
    if (/\b(db|dumbbell|goblet|sumo)\b/.test(n)) return "Dumbbell";
    if (/\bcable\b/.test(n)) return "Cable";
    if (/\b(machine|leg press|lat pulldown|smith)\b/.test(n)) return "Machine";
    return exercise?.startValue == null || exercise?.startValue === "" ? "Bodyweight" : "Barbell";
  },

  inferDefaultWeightMode(equipmentType, exerciseName = "") {
    if (equipmentType !== "Dumbbell") return "total";
    const n = String(exerciseName || "").toLowerCase();
    if (/\b(goblet|single[- ]?arm|1[- ]?arm|sumo|crunch|triceps?|overhead ext(?:ension)?|bent[- ]?over row|lateral lunge|woodchop|suitcase)\b/.test(n)) {
      return "total";
    }
    return "perSide";
  },

  parsePrescriptionRange(setsReps) {
    const str = String(setsReps || "").trim();
    const match = str.match(/(\d+)\s*[×x]\s*(\d+)(?:\s*[–-]\s*(\d+))?/i);
    if (!match) return { sets: 3, minReps: 10, maxReps: 10 };
    const sets = Math.max(1, Number.parseInt(match[1], 10) || 3);
    const minReps = Math.max(1, Number.parseInt(match[2], 10) || 10);
    const maxReps = match[3] ? Math.max(minReps, Number.parseInt(match[3], 10) || minReps) : minReps;
    return { sets, minReps, maxReps };
  },

  getAchievableIncrements(plates, isPerSide) {
    const sortedPlates = [...new Set((plates || []).map(Number))].filter(p => p > 0).sort((a, b) => a - b);
    if (sortedPlates.length === 0) return [1.5, 2.5, 5];

    const jumps = new Set();
    if (isPerSide) {
      for (const p of sortedPlates) {
        jumps.add(p);
        jumps.add(p * 2);
      }
      for (let i = 0; i < sortedPlates.length; i++) {
        for (let j = i + 1; j < sortedPlates.length; j++) {
          jumps.add(sortedPlates[i] + sortedPlates[j]);
          jumps.add(sortedPlates[i] * 2 + sortedPlates[j] * 2);
        }
      }
    } else {
      for (const p of sortedPlates) jumps.add(p * 2);
      for (let i = 0; i < sortedPlates.length; i++) {
        for (let j = i + 1; j < sortedPlates.length; j++) {
          jumps.add(sortedPlates[i] * 2 + sortedPlates[j] * 2);
        }
      }
      for (const p of sortedPlates) jumps.add(p * 4);
    }
    return Array.from(jumps).sort((a, b) => a - b);
  },

  computePlateBreakdown(targetWeight, baseWeight, plates = [1.5, 2.5, 5], divideByTwo = true) {
    const target = Number(targetWeight);
    const base = Number(baseWeight);
    if (!Number.isFinite(target) || !Number.isFinite(base) || target <= base) return null;

    const needed = divideByTwo ? (target - base) / 2 : (target - base);
    const rawTarget = Math.round(needed * 1000);
    if (rawTarget <= 0) return null;

    const sortedPlates = [...new Set((plates || []).map(Number))]
      .filter(p => Number.isFinite(p) && p > 0)
      .sort((a, b) => b - a);
    const rawPlates = sortedPlates.map(p => Math.round(p * 1000)).filter(u => u > 0);
    if (rawPlates.length === 0) return null;

    const gcd = (a, b) => (b === 0 ? a : gcd(b, a % b));
    let factor = rawTarget;
    for (const u of rawPlates) factor = gcd(factor, u);
    const targetUnits = rawTarget / factor;
    if (targetUnits <= 0 || targetUnits > 50000) return null;
    const pUnitsList = rawPlates.map(u => u / factor);

    const dp = new Array(targetUnits + 1).fill(Infinity);
    const choice = new Array(targetUnits + 1).fill(-1);
    dp[0] = 0;

    for (let u = 1; u <= targetUnits; u++) {
      for (let i = 0; i < pUnitsList.length; i++) {
        const pUnits = pUnitsList[i];
        if (pUnits <= u && dp[u - pUnits] + 1 < dp[u]) {
          dp[u] = dp[u - pUnits] + 1;
          choice[u] = i;
        }
      }
    }

    if (!Number.isFinite(dp[targetUnits])) return null;

    const counts = new Map();
    let cur = targetUnits;
    while (cur > 0 && choice[cur] !== -1) {
      const p = sortedPlates[choice[cur]];
      counts.set(p, (counts.get(p) || 0) + 1);
      cur -= pUnitsList[choice[cur]];
    }

    return sortedPlates
      .filter(p => counts.has(p))
      .map(p => ({ plate: p, count: counts.get(p) }));
  },

  _rpeToFeeling(rpe) {
    if (rpe == null || rpe === "") return "good";
    const value = Number(rpe);
    if (value <= 3) return "very_easy";
    if (value <= 6) return "good";
    if (value <= 8) return "challenging";
    return "very_hard";
  },

  _extractLogCompletion(log) {
    if (!log) return { sets: 0, reps: 0 };
    if (Array.isArray(log.sets)) {
      const repVals = log.sets.map(s => Number(s?.reps ?? s ?? 0)).filter(n => Number.isFinite(n) && n >= 0);
      return {
        sets: log.sets.length,
        reps: repVals.length > 0 ? Math.min(...repVals) : 0
      };
    }
    const sets = Number(log.sets || 0);
    let reps = 0;
    if (typeof log.reps === "string" && log.reps.includes(",")) {
      const repVals = log.reps.split(",").map(s => Number.parseInt(s.trim(), 10)).filter(n => Number.isFinite(n) && n >= 0);
      reps = repVals.length > 0 ? Math.min(...repVals) : 0;
    } else {
      reps = Number.parseInt(log.reps, 10) || 0;
    }
    return { sets, reps };
  },

  evaluateReadinessGovernor({ readinessLogs = [], sleepLogs = [], previousLog = null, date = "" } = {}) {
    const reasons = [];
    const addReason = msg => {
      if (msg && !reasons.includes(msg)) reasons.push(msg);
    };
    const numOrNull = v => (v != null && v !== "" && Number.isFinite(Number(v))) ? Number(v) : null;

    const rToday = Array.isArray(readinessLogs) && date
      ? readinessLogs.find(r => r && r.date === date)
      : null;
    const sToday = Array.isArray(sleepLogs) && date
      ? sleepLogs.find(s => s && s.date === date)
      : null;

    const sleepHours = numOrNull(rToday?.sleep ?? rToday?.sleepHours ?? sToday?.totalHours ?? sToday?.sleep);
    const soreness = numOrNull(rToday?.soreness);
    const motivation = numOrNull(rToday?.motivation);

    if (sleepHours != null && sleepHours < 6) {
      addReason(`sleep ${sleepHours}h`);
    }
    if (soreness != null && soreness >= 4) {
      addReason(`soreness ${soreness}/5`);
    }
    if (motivation != null && motivation > 0 && motivation <= 2) {
      addReason(`low motivation ${motivation}/5`);
    }

    if (previousLog) {
      const feel = previousLog.feeling || (previousLog.rpe != null ? this._rpeToFeeling(previousLog.rpe) : "");
      if (feel === "pain") addReason("last session rated pain");
      else if (feel === "very_hard") addReason("last session rated very hard");
    }

    return {
      fatigued: reasons.length > 0,
      reasons,
      severity: reasons.length >= 2 || reasons.includes("last session rated pain") ? "high" : (reasons.length === 1 ? "moderate" : "none")
    };
  },

  snapDownToAchievableWeight(targetWeight, exercise, plates = [1.5, 2.5, 5], equipmentConfig = {}) {
    const target = Number(targetWeight);
    if (!Number.isFinite(target) || target <= 0) return 0;

    const isPerSide = exercise?.weightMode === "perSide";
    const eqType = this.inferEquipmentType(exercise);
    const hasPlateBar = (eqType === "Barbell" && !isPerSide) || (eqType === "Dumbbell" && isPerSide);
    const rawBar = Number(equipmentConfig?.barbellWeight);
    const rawHandle = Number(equipmentConfig?.dbHandleWeight);
    const baseWeight = eqType === "Barbell" && !isPerSide
      ? (Number.isFinite(rawBar) && rawBar > 0 ? rawBar : 20)
      : (eqType === "Dumbbell" && isPerSide ? (Number.isFinite(rawHandle) && rawHandle >= 0 ? rawHandle : 2) : 0);

    const validPlates = Array.isArray(plates) ? plates.map(Number).filter(p => Number.isFinite(p) && p > 0) : [];
    const hasQuarterStep = validPlates.some(p => Math.round((p * 100) % 50) !== 0);
    const step = hasQuarterStep ? 0.25 : 0.5;
    const invStep = 1 / step;

    if (!hasPlateBar) {
      const snapped = Math.floor(target * invStep) / invStep;
      return snapped > 0 ? snapped : step;
    }

    if (validPlates.length === 0 || target <= baseWeight) return baseWeight;
    const isBarbell = eqType === "Barbell" && !isPerSide;
    const start = Math.floor(target * invStep) / invStep;
    const maxIterations = 200;
    let steps = 0;
    for (let w = start; w >= baseWeight && steps < maxIterations; w = Math.round((w - step) * 100) / 100, steps++) {
      if (w === baseWeight || this.computePlateBreakdown(w, baseWeight, validPlates, isBarbell) !== null) {
        return w;
      }
    }
    return baseWeight;
  },

  computeDoubleProgression({ exercise, logs = [], plates = [1.5, 2.5, 5], equipmentConfig = {}, readinessState = null }) {
    if (!exercise) return null;
    const sortedLogs = [...(Array.isArray(logs) ? logs : [])].sort((a, b) =>
      (b?.date || "").localeCompare(a?.date || "") || ((Number(b?.timestamp) || 0) - (Number(a?.timestamp) || 0))
    );
    const latestChronological = sortedLogs[0] || null;
    const previous = sortedLogs.find(l => !l?.lightened) || latestChronological;
    const isPerSide = exercise.weightMode === "perSide";
    const eqType = this.inferEquipmentType(exercise);
    const { sets: targetSets, minReps, maxReps } = this.parsePrescriptionRange(exercise.setsReps);
    const hasNumericWeight = v => v != null && v !== "" && Number.isFinite(Number(v));

    // Merge readinessState with latestChronological pain/very_hard check (deduplicated)
    const fatigueReasons = [...(Array.isArray(readinessState?.reasons) ? readinessState.reasons : [])];
    if (latestChronological) {
      const latestFeel = latestChronological.feeling || (latestChronological.rpe != null ? this._rpeToFeeling(latestChronological.rpe) : "");
      if (latestFeel === "pain" && !fatigueReasons.includes("last session rated pain")) {
        fatigueReasons.push("last session rated pain");
      } else if (latestFeel === "very_hard" && !fatigueReasons.includes("last session rated very hard")) {
        fatigueReasons.push("last session rated very hard");
      }
    }
    const isFatigued = Boolean(readinessState?.fatigued || fatigueReasons.length > 0);

    let recWeight = null;
    let recReps = minReps;
    let reason = "";
    let overloadType = "initial";

    const isWeighted = previous ? hasNumericWeight(previous.weight) : hasNumericWeight(exercise.startValue);

    if (!isWeighted) {
      if (!previous) {
        recReps = minReps;
        if (isFatigued) {
          overloadType = "hold_fatigue";
          reason = `Readiness hold (${fatigueReasons.join(", ")}) — stay at ${recReps}${exercise.metric === "seconds" ? "s" : " reps"}`;
        } else {
          reason = exercise.startLabel || "Bodyweight / Timed baseline";
        }
      } else {
        const feel = previous.feeling || this._rpeToFeeling(previous.rpe);
        const progressable = ["very_easy", "easy", "good_easy", "good"].includes(feel);
        const { sets: doneSets, reps: doneReps } = this._extractLogCompletion(previous);
        const step = exercise.metric === "seconds" ? 5 : 1;
        if (isFatigued) {
          recReps = doneReps > 0 ? Math.max(minReps, doneReps) : minReps;
          overloadType = "hold_fatigue";
          reason = `Readiness hold (${fatigueReasons.join(", ")}) — maintain ${recReps}${exercise.metric === "seconds" ? "s" : " reps"}`;
        } else if (doneSets >= targetSets && doneReps >= maxReps && progressable) {
          recReps = doneReps + step;
          overloadType = "increase";
          reason = `Progressive overload: +${step}${exercise.metric === "seconds" ? "s" : " rep"} (hit ${doneSets}×${doneReps} cleanly)`;
        } else {
          recReps = doneReps > 0 ? Math.max(minReps, doneReps) : minReps;
          overloadType = "maintain";
          reason = recReps > maxReps
            ? `Hold ${recReps}${exercise.metric === "seconds" ? "s" : " reps"} — last session felt ${feel.replace("_", " ")}`
            : `Consolidate at ${recReps}${exercise.metric === "seconds" ? "s" : " reps"} toward ${targetSets}×${maxReps}`;
        }
      }
      const fatigueGate = isFatigued ? {
        fatigued: true,
        reasons: fatigueReasons,
        severity: fatigueReasons.length >= 2 || fatigueReasons.includes("last session rated pain") ? "high" : "moderate",
        lightenedTarget: {
          weight: null,
          reps: Math.max(1, recReps - (exercise.metric === "seconds" ? 5 : 2)),
          sets: Math.max(1, targetSets - 1),
          label: `${Math.max(1, targetSets - 1)} × ${Math.max(1, recReps - (exercise.metric === "seconds" ? 5 : 2))}${exercise.metric === "seconds" ? "s" : " reps"}`
        }
      } : null;
      return {
        recommendedWeight: null,
        recommendedReps: recReps,
        formattedWeight: exercise.startLabel || "Bodyweight",
        reason,
        overloadType,
        previousWeight: null,
        possibleJumps: [],
        plateBreakdown: null,
        plates,
        fatigueGate
      };
    }

    if (!previous) {
      recWeight = Number(exercise.startValue);
      recReps = minReps;
      if (isFatigued) {
        overloadType = "hold_fatigue";
        reason = `Readiness hold (${fatigueReasons.join(", ")}) — stay at ${recWeight}${exercise.unit || "kg"} × ${minReps}`;
      } else {
        overloadType = "initial";
        reason = `Starting plan weight: ${recWeight}${exercise.unit || "kg"} × ${minReps}`;
      }
    } else {
      const prevW = Number(previous.weight);
      const feel = previous.feeling || this._rpeToFeeling(previous.rpe);
      const progressable = ["very_easy", "easy", "good_easy", "good"].includes(feel);
      const { sets: doneSets, reps: doneReps } = this._extractLogCompletion(previous);
      const increments = this.getAchievableIncrements(plates, isPerSide);
      const smallestInc = increments[0] || (isPerSide ? 1.5 : 3.0);
      const widened = prevW > 0 && (smallestInc / prevW) > 0.10;
      const activeMax = widened ? maxReps + 2 : maxReps;

      if (isFatigued) {
        recWeight = prevW;
        recReps = Math.max(minReps, Math.min(activeMax, doneReps || minReps));
        overloadType = "hold_fatigue";
        reason = `Readiness hold (${fatigueReasons.join(", ")}) — maintain ${prevW}${exercise.unit || "kg"} × ${recReps}`;
      } else if (doneSets >= targetSets && doneReps >= activeMax && progressable) {
        recWeight = Math.round((prevW + smallestInc) * 100) / 100;
        recReps = minReps;
        overloadType = "increase";
        reason = `Progressive overload: +${smallestInc}kg (hit ${doneSets}×${doneReps}, reset to ${minReps} reps)`;
      } else if (!progressable) {
        recWeight = prevW;
        recReps = Math.max(minReps, Math.min(activeMax, doneReps || minReps));
        overloadType = "maintain";
        reason = `Maintain ${prevW}kg × ${recReps} — last session felt ${feel.replace("_", " ")}`;
      } else {
        recWeight = prevW;
        recReps = Math.min(activeMax, Math.max(minReps, doneReps + 1));
        overloadType = widened && doneReps >= maxReps ? "climb" : "maintain";
        reason = widened && doneReps >= maxReps
          ? `Hold ${prevW}kg & climb to ${recReps} reps (+${smallestInc}kg jump >10% — bridge to ${activeMax} reps first)`
          : `Hold ${prevW}kg & aim for ${recReps} reps toward ${activeMax}-rep ceiling`;
      }
    }

    let plateBreakdown = null;
    if (recWeight != null && Number.isFinite(recWeight)) {
      if (eqType === "Barbell" && !isPerSide) {
        plateBreakdown = this.computePlateBreakdown(recWeight, Number(equipmentConfig?.barbellWeight || 20), plates, true);
      } else if (eqType === "Dumbbell" && isPerSide) {
        plateBreakdown = this.computePlateBreakdown(recWeight, Number(equipmentConfig?.dbHandleWeight || 2), plates, false);
      }
    }

    const baseW = previous ? Number(previous.weight) : recWeight;
    const possibleJumps = this.getAchievableIncrements(plates, isPerSide).slice(0, 4).map(inc => {
      const totalWeight = Math.round((baseW + inc) * 100) / 100;
      return { increment: inc, totalWeight, label: `+${inc}kg (${totalWeight}kg)` };
    });

    let fatigueGate = null;
    if (isFatigued && recWeight != null) {
      const lightW = this.snapDownToAchievableWeight(recWeight * 0.9, exercise, plates, equipmentConfig);
      let lightBreakdown = null;
      if (eqType === "Barbell" && !isPerSide) {
        lightBreakdown = this.computePlateBreakdown(lightW, Number(equipmentConfig?.barbellWeight || 20), plates, true);
      } else if (eqType === "Dumbbell" && isPerSide) {
        lightBreakdown = this.computePlateBreakdown(lightW, Number(equipmentConfig?.dbHandleWeight || 2), plates, false);
      }
      fatigueGate = {
        fatigued: true,
        reasons: fatigueReasons,
        severity: fatigueReasons.length >= 2 || fatigueReasons.includes("last session rated pain") ? "high" : "moderate",
        lightenedTarget: {
          weight: lightW,
          reps: recReps,
          sets: targetSets,
          plateBreakdown: lightBreakdown,
          label: `${lightW}${exercise.unit || "kg"}${isPerSide ? " each" : ""}`
        }
      };
    }

    return {
      recommendedWeight: recWeight,
      recommendedReps: recReps,
      formattedWeight: `${Number(recWeight.toFixed(2))}${exercise.unit || "kg"}${isPerSide ? " each" : ""}`,
      reason,
      overloadType,
      previousWeight: previous?.weight ?? null,
      possibleJumps,
      plateBreakdown,
      plates,
      fatigueGate
    };
  },

  calculateBrzycki1RM(weight, reps) {
    const w = Number(weight) || 0;
    const r = Number(reps) || 0;
    if (w <= 0 || r <= 0) return 0;
    if (r === 1) return Math.round(w * 10) / 10;
    if (r >= 37) return Math.round(w * 10) / 10;
    return Math.round(w * (36 / (37 - r)) * 10) / 10;
  },

  /**
   * Compute true session tonnage from individual sets:
   * - Weighted: sum(set.weight * set.reps) across sets with positive weight & reps
   * - Bodyweight: sum(set.reps)
   */
  computeSessionTonnage(sets, isBodyweight = false) {
    if (!Array.isArray(sets) || sets.length === 0) return 0;
    if (isBodyweight) {
      return sets.reduce((sum, s) => sum + Math.max(0, Number(s?.reps) || 0), 0);
    }
    const raw = sets.reduce((sum, s) => {
      const w = Number(s?.weight);
      const r = Number(s?.reps);
      if (Number.isFinite(w) && w > 0 && Number.isFinite(r) && r > 0) {
        return sum + w * r;
      }
      return sum;
    }, 0);
    return Math.round(raw * 10) / 10;
  },

  /**
   * Resolve canonical exercise history across flat and legacy nested-set logs,
   * matching by exerciseId first (regardless of sessionId) with normalizedName fallback.
   */
  resolveExerciseHistory(profileData, exercise, options = {}) {
    const rawLogs = Array.isArray(profileData) ? profileData : (profileData?.logs || []);
    const excludeId = options.excludeId != null ? String(options.excludeId) : null;
    const limit = Number.isInteger(options.limit) && options.limit > 0 ? options.limit : 3;

    const targetId = exercise?.id || "";
    const targetName = exercise?.name || "";
    const flat = this.flattenAllLogs(rawLogs).filter(entry => {
      const entryDocId = entry.sourceId || (entry.id != null ? String(entry.id) : null);
      if (excludeId && entryDocId === excludeId) return false;
      return this.matchesExercise(entry, targetId, targetName);
    });

    const byDate = new Map();
    flat.forEach(entry => {
      const date = entry.date || "";
      if (!date) return;
      if (!byDate.has(date)) {
        byDate.set(date, {
          date,
          sets: [],
          feeling: null,
          rpe: null,
          notes: [],
          docIds: new Set()
        });
      }
      const bucket = byDate.get(date);
      const docId = entry.sourceId || (entry.id != null ? String(entry.id) : null);
      if (docId) bucket.docIds.add(docId);

      if (Array.isArray(entry.setsArray) && entry.setsArray.length > 0) {
        entry.setsArray.forEach(s => {
          bucket.sets.push({ weight: Number(s.weight) || 0, reps: Number(s.reps) || 0 });
        });
      } else {
        const setCount = Math.max(1, Number(entry.sets) || 1);
        const weightVal = entry.weight != null && Number.isFinite(Number(entry.weight)) ? Number(entry.weight) : 0;
        const repsVal = Number.isFinite(Number(entry.reps)) ? Number(entry.reps) : 0;
        for (let i = 0; i < setCount; i++) {
          bucket.sets.push({ weight: weightVal, reps: repsVal });
        }
      }
      if (!bucket.feeling && entry.feeling) bucket.feeling = entry.feeling;
      if (bucket.rpe == null && entry.rpe != null) bucket.rpe = entry.rpe;
      if (entry.notes && !bucket.notes.includes(entry.notes)) bucket.notes.push(entry.notes);
    });

    const sessions = Array.from(byDate.values())
      .sort((a, b) => b.date.localeCompare(a.date))
      .map(sess => {
        const totalSets = sess.sets.length;
        const totalReps = sess.sets.reduce((sum, s) => sum + s.reps, 0);
        const maxWeight = sess.sets.length ? Math.max(0, ...sess.sets.map(s => s.weight)) : 0;
        const isBodyweight = maxWeight === 0;
        const volume = this.computeSessionTonnage(sess.sets, isBodyweight);
        const max1RM = sess.sets.length ? Math.max(0, ...sess.sets.map(s => this.calculateBrzycki1RM(s.weight, s.reps))) : 0;
        const firstSet = sess.sets[0] || { weight: 0, reps: 0 };
        return {
          date: sess.date,
          sets: sess.sets,
          totalSets,
          totalReps,
          maxWeight,
          isBodyweight,
          volume,
          max1RM,
          feeling: sess.feeling,
          rpe: sess.rpe,
          notes: sess.notes,
          docIds: Array.from(sess.docIds),
          representative: {
            date: sess.date,
            weight: isBodyweight ? null : maxWeight,
            sets: totalSets,
            reps: firstSet.reps,
            feeling: sess.feeling,
            rpe: sess.rpe,
            notes: sess.notes.join(" · ")
          }
        };
      });

    let allTimePr = null;
    sessions.forEach(sess => {
      const sessMaxReps = sess.sets.length ? Math.max(0, ...sess.sets.map(s => s.reps)) : 0;
      if (!allTimePr) {
        allTimePr = {
          maxWeight: sess.maxWeight,
          max1RM: sess.max1RM,
          maxReps: sessMaxReps,
          date: sess.date
        };
        return;
      }
      if (sess.maxWeight > allTimePr.maxWeight || (sess.maxWeight === allTimePr.maxWeight && sess.max1RM > allTimePr.max1RM)) {
        allTimePr.maxWeight = sess.maxWeight;
        allTimePr.max1RM = sess.max1RM;
        allTimePr.maxReps = Math.max(allTimePr.maxReps, sessMaxReps);
        allTimePr.date = sess.date;
      } else if (sess.maxWeight === 0 && allTimePr.maxWeight === 0 && sessMaxReps > allTimePr.maxReps) {
        allTimePr.maxReps = sessMaxReps;
        allTimePr.date = sess.date;
      }
    });

    return {
      sessions,
      recentSessions: sessions.slice(0, limit),
      latest: sessions[0] || null,
      allTimePr
    };
  },

  /**
   * Group strength and run logs by canonical exerciseId (with normalizedName fallback
   * for legacy ID-less logs) so renaming an exercise keeps one continuous curve.
   */
  groupProgressLogsByExercise(rawLogs, programSessions = []) {
    const idToExercise = new Map();
    const normToExerciseId = new Map();
    const runSessionNames = new Map();

    (Array.isArray(programSessions) ? programSessions : []).forEach(sess => {
      if (!sess) return;
      if (sess.type === "run") {
        runSessionNames.set(sess.id, sess.name || "Run");
      }
      (sess.groups || []).forEach(g => {
        (g.exercises || []).forEach(ex => {
          if (!ex?.id) return;
          idToExercise.set(ex.id, ex);
          const norm = this.normalizeName(ex.name);
          if (norm && !normToExerciseId.has(norm)) {
            normToExerciseId.set(norm, ex.id);
          }
        });
      });
    });

    const groups = new Map();

    // 1. Strength logs via flattenAllLogs
    const flatStrength = this.flattenAllLogs(rawLogs);
    flatStrength.forEach(entry => {
      const norm = this.normalizeName(entry.exerciseName);
      const explicitId = entry.hasExplicitExerciseId ? entry.exerciseId : null;
      const canonicalId = explicitId || normToExerciseId.get(norm) || null;
      const key = canonicalId ? `ex:${canonicalId}` : `name:${norm || "unknown"}`;
      const activeExercise = canonicalId ? idToExercise.get(canonicalId) : null;
      const canonicalName = activeExercise?.name || entry.exerciseName || "Exercise";

      let setsList;
      if (Array.isArray(entry.setsArray) && entry.setsArray.length > 0) {
        setsList = entry.setsArray.map(s => ({
          weight: Number(s.weight) || 0,
          reps: Number(s.reps) || 0,
          rpe: s.rpe != null ? s.rpe : entry.rpe
        }));
      } else {
        const setCount = Math.max(1, Number(entry.sets) || 1);
        const w = entry.weight != null && Number.isFinite(Number(entry.weight)) ? Number(entry.weight) : 0;
        const r = Number.isFinite(Number(entry.reps)) ? Number(entry.reps) : 0;
        setsList = Array.from({ length: setCount }, () => ({ weight: w, reps: r, rpe: entry.rpe }));
      }

      if (!groups.has(key)) {
        groups.set(key, {
          key,
          canonicalId,
          canonicalName,
          type: "exercise",
          entries: []
        });
      }
      groups.get(key).entries.push({
        ...entry,
        parentId: entry.sourceId || (entry.id != null ? String(entry.id) : null),
        setsList
      });
    });

    // 2. Run logs
    (Array.isArray(rawLogs) ? rawLogs : []).forEach(log => {
      if (!log || (log.type !== "run" && log.sessionId !== "run")) return;
      if (!log.date) return;
      const runId = log.sessionId || log.exerciseId || "run";
      const key = `run:${runId}`;
      const canonicalName = runSessionNames.get(runId) || log.exerciseName || "Run";
      const dist = Number(log.distance);
      const dur = Number(log.duration);
      const pace = (Number.isFinite(dist) && dist > 0 && Number.isFinite(dur) && dur > 0)
        ? Math.round((dur / dist) * 100) / 100
        : 0;

      if (!groups.has(key)) {
        groups.set(key, {
          key,
          canonicalId: runId,
          canonicalName,
          type: "run",
          entries: []
        });
      }
      groups.get(key).entries.push({
        id: log.id,
        parentId: log.id != null ? String(log.id) : null,
        sourceId: log.id != null ? String(log.id) : `${log.date}-run`,
        date: log.date,
        timestamp: log.timestamp || (log.date ? new Date(log.date).getTime() : 0),
        distance: Number.isFinite(dist) && dist > 0 ? dist : 0,
        duration: Number.isFinite(dur) && dur > 0 ? dur : 0,
        pace,
        paceMinPerKm: pace > 0 ? pace : null,
        effort: log.effort || "",
        notes: log.notes || ""
      });
    });

    return Array.from(groups.values()).sort((a, b) => a.canonicalName.localeCompare(b.canonicalName));
  },

  /**
   * Apply a PlanView session update while preserving same-week weekOverrides
   * unless the edited session's permanent day changed (in which case only that
   * session's override is pruned).
   */
  applyPlanSessionUpdate(cur, updatedSession, activeSessionId, now = Date.now()) {
    let dayChanged = false;
    const nextSessions = (cur?.sessions || []).map(s => {
      if (s.id !== updatedSession?.id && s.id !== activeSessionId) return s;
      if (s.day !== updatedSession.day) dayChanged = true;
      return updatedSession;
    });
    let nextOverrides = cur?.weekOverrides && typeof cur.weekOverrides === "object" ? cur.weekOverrides : {};
    if (dayChanged && updatedSession?.id) {
      const cleaned = {};
      Object.keys(nextOverrides).forEach(wk => {
        const wkObj = nextOverrides[wk];
        if (!wkObj || typeof wkObj !== "object") return;
        const rest = { ...wkObj };
        delete rest[updatedSession.id];
        if (Object.keys(rest).length > 0) cleaned[wk] = rest;
      });
      nextOverrides = cleaned;
    }
    return {
      sessions: nextSessions,
      weekOverrides: nextOverrides,
      dayChanged,
      now
    };
  },

  /**
   * Filter and sort HistoryView logs by typeFilter ("all" | "exercise" | "run" | "pr")
   * and case-insensitive searchQuery across exerciseName, activeName, notes, and date.
   */
  filterHistoryLogs(logsList, { searchQuery = "", typeFilter = "all", resolveActiveName = null, isPrFn = null } = {}) {
    const list = Array.isArray(logsList) ? logsList : [];
    const sortedAll = [...list].sort((a, b) => (b.date || "").localeCompare(a.date || "") || String(b.id).localeCompare(String(a.id)));
    const q = String(searchQuery || "").trim().toLowerCase();
    return sortedAll.filter(log => {
      if (!log) return false;
      if (typeFilter === "exercise" && log.type === "run") return false;
      if (typeFilter === "run" && log.type !== "run") return false;
      if (typeFilter === "pr" && !(log.type === "exercise" && typeof isPrFn === "function" && isPrFn(list, log.exerciseId, log))) return false;
      if (q) {
        const activeName = typeof resolveActiveName === "function" ? resolveActiveName(log) : "";
        const haystack = [log.exerciseName, activeName, log.notes, log.date].filter(Boolean).join(" ").toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  },

  /**
   * Append a new mutation to an outbox array without mutating the input array.
   */
  enqueueMutationItem(queue, userId, type, payload, now = Date.now()) {
    const list = Array.isArray(queue) ? [...queue] : [];
    const mutation = {
      id: "mut_" + now + "_" + Math.random().toString(36).slice(2, 7),
      userId,
      type,
      payload,
      retryCount: 0,
      timestamp: now
    };
    list.push(mutation);
    return { queue: list, mutation };
  },

  /**
   * Advance retry metadata for a failed outbox item and classify whether it
   * has reached the dead-letter threshold (default: 3 failed flush attempts).
   */
  advanceMutationRetry(item, errorMsg, maxRetries = 3, now = Date.now()) {
    const retries = (Number(item?.retryCount) || 0) + 1;
    const msg = errorMsg || "Unknown sync error";
    const updated = {
      ...(item || {}),
      retryCount: retries,
      lastError: msg,
      lastAttempt: now
    };
    return {
      item: updated,
      deadLetter: retries >= maxRetries,
      reason: retries >= maxRetries ? `Exceeded ${maxRetries} attempts: ${msg}` : null
    };
  },

  /**
   * Derive the truthful Header sync pill state from connectivity, syncStatus,
   * pending outbox count, and dead-letter count.
   */
  deriveSyncReceiptState({ isOnline = true, syncStatus = "local-only", queueCount = 0, deadLetterCount = 0 } = {}) {
    const q = Math.max(0, Number(queueCount) || 0);
    const dlq = Math.max(0, Number(deadLetterCount) || 0);

    if (!isOnline) {
      return {
        statusText: q > 0 ? `Offline (${q} queued)` : "Offline",
        dotColor: "#f59e0b",
        glow: false
      };
    }
    if (dlq > 0) {
      return {
        statusText: "Sync failed — tap to retry",
        dotColor: "#ef4444",
        glow: false
      };
    }
    if (q > 0) {
      return {
        statusText: syncStatus === "syncing" ? `Syncing (${q})…` : `Saved locally · Retry pending (${q})`,
        dotColor: "#f59e0b",
        glow: false
      };
    }
    if (syncStatus === "synced") {
      return { statusText: "Cloud Synced", dotColor: "#10b981", glow: true };
    }
    if (syncStatus === "syncing") {
      return { statusText: "Syncing…", dotColor: "#3b82f6", glow: false };
    }
    if (syncStatus === "connecting") {
      return { statusText: "Connecting…", dotColor: "#3b82f6", glow: false };
    }
    return { statusText: "Local cache", dotColor: "#3b82f6", glow: false };
  },

  /**
   * Return curated equipment-diverse swap alternatives for an exercise,
   * excluding the exercise itself.
   */
  getSwapAlternatives(exercise) {
    const name = String(exercise?.name || "").trim();
    const norm = this.normalizeName(name);
    const idNorm = this.normalizeName(exercise?.id || "");

    const groups = [
      {
        keywords: ["bench", "chestpress", "floorpress", "pushup", "dip", "pec"],
        items: [
          { name: "Barbell Bench Press", equipmentType: "Barbell", weightMode: "total", factorFromBarbellTotal: 1.0 },
          { name: "Dumbbell Bench Press", equipmentType: "Dumbbell", weightMode: "perSide", factorFromBarbellTotal: 0.35 },
          { name: "Incline Dumbbell Press", equipmentType: "Dumbbell", weightMode: "perSide", factorFromBarbellTotal: 0.32 },
          { name: "Cable Chest Press", equipmentType: "Cable", weightMode: "total", factorFromBarbellTotal: 0.7 },
          { name: "Push-Ups", equipmentType: "Bodyweight", weightMode: "total", factorFromBarbellTotal: 0 }
        ]
      },
      {
        keywords: ["squat", "goblet", "legpress", "lunge", "splitsquat", "bulgarian"],
        items: [
          { name: "Barbell Back Squat", equipmentType: "Barbell", weightMode: "total", factorFromBarbellTotal: 1.0 },
          { name: "Dumbbell Goblet Squat", equipmentType: "Dumbbell", weightMode: "total", factorFromBarbellTotal: 0.45 },
          { name: "Dumbbell Bulgarian Split Squat", equipmentType: "Dumbbell", weightMode: "perSide", factorFromBarbellTotal: 0.2 },
          { name: "Bodyweight Split Squat", equipmentType: "Bodyweight", weightMode: "total", factorFromBarbellTotal: 0 }
        ]
      },
      {
        keywords: ["rdl", "deadlift", "hipthrust", "hinge", "goodmorning", "hamstring"],
        items: [
          { name: "Barbell RDL", equipmentType: "Barbell", weightMode: "total", factorFromBarbellTotal: 1.0 },
          { name: "Dumbbell RDL", equipmentType: "Dumbbell", weightMode: "perSide", factorFromBarbellTotal: 0.35 },
          { name: "Barbell Hip Thrust", equipmentType: "Barbell", weightMode: "total", factorFromBarbellTotal: 1.1 },
          { name: "Single-Leg Glute Bridge", equipmentType: "Bodyweight", weightMode: "total", factorFromBarbellTotal: 0 }
        ]
      },
      {
        keywords: ["row", "pullup", "pulldown", "chinup", "lat"],
        items: [
          { name: "Barbell Bent-Over Row", equipmentType: "Barbell", weightMode: "total", factorFromBarbellTotal: 1.0 },
          { name: "Single-Arm Dumbbell Row", equipmentType: "Dumbbell", weightMode: "total", factorFromBarbellTotal: 0.4 },
          { name: "Cable Seated Row", equipmentType: "Cable", weightMode: "total", factorFromBarbellTotal: 0.85 },
          { name: "Lat Pulldown", equipmentType: "Cable", weightMode: "total", factorFromBarbellTotal: 0.85 },
          { name: "Inverted Row", equipmentType: "Bodyweight", weightMode: "total", factorFromBarbellTotal: 0 }
        ]
      },
      {
        keywords: ["ohp", "overhead", "shoulderpress", "arnold", "lateralraise"],
        items: [
          { name: "Barbell Overhead Press", equipmentType: "Barbell", weightMode: "total", factorFromBarbellTotal: 1.0 },
          { name: "Dumbbell Overhead Press", equipmentType: "Dumbbell", weightMode: "perSide", factorFromBarbellTotal: 0.35 },
          { name: "Cable Shoulder Press", equipmentType: "Cable", weightMode: "total", factorFromBarbellTotal: 0.75 },
          { name: "Pike Push-Ups", equipmentType: "Bodyweight", weightMode: "total", factorFromBarbellTotal: 0 }
        ]
      },
      {
        keywords: ["curl", "bicep", "hammer"],
        items: [
          { name: "Barbell Bicep Curl", equipmentType: "Barbell", weightMode: "total", factorFromBarbellTotal: 1.0 },
          { name: "Dumbbell Bicep Curl", equipmentType: "Dumbbell", weightMode: "perSide", factorFromBarbellTotal: 0.38 },
          { name: "Dumbbell Hammer Curl", equipmentType: "Dumbbell", weightMode: "perSide", factorFromBarbellTotal: 0.4 },
          { name: "Cable Rope Curl", equipmentType: "Cable", weightMode: "total", factorFromBarbellTotal: 0.8 }
        ]
      },
      {
        keywords: ["tricep", "pushdown", "skullcrusher", "extension"],
        items: [
          { name: "Cable Tricep Pushdown", equipmentType: "Cable", weightMode: "total", factorFromBarbellTotal: 0.8 },
          { name: "Dumbbell Overhead Tricep Extension", equipmentType: "Dumbbell", weightMode: "total", factorFromBarbellTotal: 0.65 },
          { name: "EZ-Bar Skullcrusher", equipmentType: "Barbell", weightMode: "total", factorFromBarbellTotal: 1.0 }
        ]
      },
      {
        keywords: ["plank", "deadbug", "pallof", "bird", "core", "ab", "carry"],
        items: [
          { name: "Cable Pallof Press", equipmentType: "Cable", weightMode: "total", factorFromBarbellTotal: 0.5 },
          { name: "Dumbbell Suitcase Carry", equipmentType: "Dumbbell", weightMode: "total", factorFromBarbellTotal: 0.7 },
          { name: "Dead Bug", equipmentType: "Bodyweight", weightMode: "total", factorFromBarbellTotal: 0 },
          { name: "Forearm Plank", equipmentType: "Bodyweight", weightMode: "total", factorFromBarbellTotal: 0 }
        ]
      }
    ];

    const matched = groups.find(g => g.keywords.some(kw => norm.includes(kw) || idNorm.includes(kw)));
    const pool = matched ? matched.items : [
      { name: "Dumbbell Alternative", equipmentType: "Dumbbell", weightMode: "perSide", factorFromBarbellTotal: 0.35 },
      { name: "Cable Alternative", equipmentType: "Cable", weightMode: "total", factorFromBarbellTotal: 0.75 },
      { name: "Bodyweight Alternative", equipmentType: "Bodyweight", weightMode: "total", factorFromBarbellTotal: 0 }
    ];

    return pool
      .map(item => ({
        ...item,
        id: this.slugify(item.name)
      }))
      .filter(item => this.normalizeName(item.name) !== norm && this.normalizeName(item.id) !== idNorm);
  },

  /**
   * Compute starting weight for a swapped exercise:
   * 1. Use targetCandidate's own logged history if available.
   * 2. Otherwise scale from originalWeight using equipment + weightMode conversion factors.
   * 3. Otherwise return null (blank).
   */
  computeSwapStartingWeight({ originalExercise, originalWeight, targetCandidate, profileData }) {
    if (!targetCandidate) return { weight: null, source: "none" };
    if (targetCandidate.equipmentType === "Bodyweight") return { weight: null, source: "none" };

    const history = this.resolveExerciseHistory(profileData, {
      id: targetCandidate.id || this.slugify(targetCandidate.name),
      name: targetCandidate.name
    }, { limit: 1 });
    const histWeight = history?.latest?.representative?.weight;
    if (histWeight != null && Number(histWeight) > 0) {
      return { weight: Number(histWeight), source: "history" };
    }

    const origW = Number(originalWeight);
    const targetFactor = Number(targetCandidate.factorFromBarbellTotal);
    if (!(origW > 0) || !(targetFactor > 0)) {
      return { weight: null, source: "none" };
    }

    const origEq = originalExercise?.equipmentType || this.inferEquipmentType(originalExercise);
    const origMode = originalExercise?.weightMode || this.inferDefaultWeightMode(origEq, originalExercise?.name);
    let origFactor = 1.0;
    if (origEq === "Dumbbell") {
      origFactor = origMode === "perSide" ? 0.35 : 0.7;
    } else if (origEq === "Cable" || origEq === "Machine") {
      origFactor = 0.75;
    } else if (origEq === "Band") {
      origFactor = 0.4;
    } else if (origEq === "Bodyweight") {
      return { weight: null, source: "none" };
    }

    const barbellEquiv = origW / origFactor;
    const rawTarget = barbellEquiv * targetFactor;
    const rounded = Math.round(rawTarget * 2) / 2;
    return rounded > 0 ? { weight: rounded, source: "estimated" } : { weight: null, source: "none" };
  },

  /**
   * Compute session completion status ("done", "partial", "today", "upcoming", "missed", "n/a")
   * crediting both direct exerciseId logs and "Just today" substitutions (substitutedFromId).
   */
  computeSessionStatusWithSubstitutions(data, session, dateStr, todayStr) {
    if (!session) return "n/a";
    const logs = Array.isArray(data?.logs) ? data.logs : [];
    const sType = session.type || (session.targetKm ? "run" : "strength");
    if (sType === "run") {
      if (logs.some(i => i.type === "run" && i.sessionId === session.id && i.date === dateStr)) {
        return "done";
      }
    } else {
      const ids = [];
      if (Array.isArray(session.groups) && session.groups.length > 0) {
        session.groups.forEach(g => (g.exercises || []).forEach(ex => { if (ex?.id) ids.push(ex.id); }));
      } else if (Array.isArray(session.exercises)) {
        session.exercises.forEach(ex => { if (ex?.id) ids.push(ex.id); });
      }
      if (ids.length === 0) return "n/a";

      const completedSet = new Set();
      logs.forEach(l => {
        if (l.date === dateStr && l.sessionId === session.id) {
          if (l.exerciseId) completedSet.add(l.exerciseId);
          if (l.substitutedFromId) completedSet.add(l.substitutedFromId);
        }
      });
      const count = ids.filter(id => completedSet.has(id)).length;
      if (count >= ids.length) return "done";
      if (dateStr === todayStr) return count > 0 ? "partial" : "today";
      if (dateStr < todayStr && dateStr >= (data?.startDate || "")) return count > 0 ? "partial" : "missed";
    }
    return dateStr > todayStr ? "upcoming" : dateStr < (data?.startDate || "") ? "n/a" : dateStr === todayStr ? "today" : "missed";
  }
};



// Also attach globally for browser / window environments
if (typeof window !== "undefined") {
  window.HG_PHYSIO_ENGINE = HG_PHYSIO_ENGINE;
}
