import { NextResponse } from "next/server";
import { appendManualCorrection } from "@/lib/correction-log";
import type { CorrectionLogRow, LeadSource, ServiceScope } from "@/lib/types";

export async function POST(request: Request) {
  const body = (await request.json()) as {
    address?: string;
    scope?: ServiceScope;
    leadSource?: LeadSource;
    sqft?: number;
    bedrooms?: number;
    bathrooms?: number;
    stories?: number;
    predictedPrice?: number;
    actualFinalPrice: number;
    notes?: string;
  };

  const actual = Number(body.actualFinalPrice);
  if (!Number.isFinite(actual) || actual <= 0) {
    return NextResponse.json({ error: "actualFinalPrice is required" }, { status: 400 });
  }

  const row: CorrectionLogRow = {
    id: crypto.randomUUID(),
    correctedAt: new Date().toISOString(),
    address: body.address ?? "",
    scope: body.scope ?? "exterior",
    leadSource: body.leadSource ?? "inbound",
    sqft: Number(body.sqft) || 2000,
    bedrooms: Number(body.bedrooms) || 3,
    bathrooms: Number(body.bathrooms) || 2,
    stories: Number(body.stories) || 2,
    predictedPrice: Number(body.predictedPrice) || 0,
    actualFinalPrice: actual,
    notes: body.notes,
  };

  await appendManualCorrection(row);
  return NextResponse.json(row);
}
