import { NextResponse } from "next/server";
import { estimateFromPricebook } from "@/lib/pricebook-estimator";
import type { EstimateRequest } from "@/lib/types";

export async function POST(request: Request) {
  const body = (await request.json()) as EstimateRequest;
  if (!body.leadSource || !body.scope || !body.panes) {
    return NextResponse.json({ error: "leadSource, scope, and panes required" }, { status: 400 });
  }
  const estimate = estimateFromPricebook(body);
  return NextResponse.json(estimate);
}
