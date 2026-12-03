import type { PropertyKind } from "./property-kind";
import type { ServiceScope, StaffingAssessment } from "./types";

export type { StaffingAssessment };

export function assessStaffing(params: {
  stories: number;
  surfaces: number;
  scope: ServiceScope;
  propertyKind: PropertyKind;
  baseHours: number;
}): StaffingAssessment {
  const ladderNotes: string[] = [];
  const crewReasons: string[] = [];
  let laborMultiplier = 1;
  const stories = Math.max(1, Math.min(3, params.stories));

  const ladderRequired = stories >= 2;
  if (ladderRequired) {
    ladderNotes.push(
      `Ladder likely needed — ${stories}-story ${params.propertyKind === "townhome" ? "townhome" : "building"}.`,
    );
    if (stories >= 3) {
      ladderNotes.push("28'+ ladder or pole system recommended for 3rd-story exterior panes.");
      laborMultiplier += 0.12;
    } else if (params.scope === "interior_exterior") {
      ladderNotes.push("Interior 2nd-floor panes add ladder setup and move time.");
      laborMultiplier += 0.08;
    } else {
      laborMultiplier += 0.05;
    }
  }

  let recommendedCrew: 1 | 2 = 1;

  if (params.baseHours >= 6.5) {
    recommendedCrew = 2;
    crewReasons.push(
      `Estimated ${params.baseHours.toFixed(1)}h exceeds 6.5h single-tech threshold.`,
    );
  }
  if (stories >= 2 && params.surfaces >= 40) {
    recommendedCrew = 2;
    crewReasons.push("2+ stories with 40+ panes — spotter + ladder workflow recommended.");
  }
  if (stories >= 3) {
    recommendedCrew = 2;
    crewReasons.push("3-story exterior — 2-tech crew for safety and speed.");
  }
  if (params.scope === "interior_exterior" && stories >= 2 && params.surfaces >= 32) {
    recommendedCrew = 2;
    crewReasons.push("Interior + exterior on multi-story home typically needs 2 techs.");
  }

  return {
    ladderRequired,
    ladderNotes,
    recommendedCrew,
    crewReasons: [...new Set(crewReasons)],
    laborMultiplier,
  };
}
