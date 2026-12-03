import { NextResponse } from "next/server";
import type { MLEstimate } from "@/lib/types";

export async function POST() {
  const estimate: MLEstimate = {
    available: false,
    message: "ML model not trained yet. Export HCP Jobs CSV and run ml/train.py (Phase 3).",
  };
  return NextResponse.json(estimate);
}
