import { NextResponse } from "next/server";
import { listEstimates, saveEstimate } from "@/lib/estimates-store";
import type { EstimatePredictionResult, SavedEstimate } from "@/lib/types";

function fieldsFromPayload(payload: unknown): Partial<SavedEstimate> {
  const p = payload as EstimatePredictionResult | null;
  if (!p?.features) return {};
  return {
    scope: p.features.scope,
    sqft: p.features.sqft,
    bedrooms: p.features.bedrooms,
    bathrooms: p.features.bathrooms,
    stories: p.features.stories,
  };
}

export async function GET() {
  const items = await listEstimates();
  return NextResponse.json(items);
}

export async function POST(request: Request) {
  const body = await request.json();
  const total = Number(body.total) || 0;
  const entry: SavedEstimate = {
    id: crypto.randomUUID(),
    createdAt: new Date().toISOString(),
    quoteSource: body.quoteSource,
    total,
    leadSource: body.leadSource,
    customerName: body.customerName,
    customerPhone: body.customerPhone,
    address: body.address,
    predictedHours: body.predictedHours,
    confidenceScore: body.confidenceScore,
    modelVersion: body.modelVersion,
    payload: body.payload,
    ...fieldsFromPayload(body.payload),
  };
  await saveEstimate(entry);
  return NextResponse.json(entry);
}
