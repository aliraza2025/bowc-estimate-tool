import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { saveEstimate } from "@/lib/estimates-store";
import {
  listOfficeLog,
  officeLogToSavedEstimate,
  saveOfficeLogEntry,
  type OfficeLogEntry,
} from "@/lib/office-log-store";
import type { LeadSource, ServiceScope } from "@/lib/types";
import type { PropertyKind } from "@/lib/property-kind";

export async function GET() {
  const rows = await listOfficeLog();
  return NextResponse.json({ entries: rows });
}

export async function POST(request: Request) {
  const body = await request.json();
  const entry: OfficeLogEntry = {
    id: randomUUID(),
    createdAt: new Date().toISOString(),
    source: "office_desk",
    address: String(body.address ?? ""),
    street: body.street ? String(body.street) : undefined,
    city: body.city ? String(body.city) : undefined,
    zip: body.zip ? String(body.zip) : undefined,
    scope: (body.scope as ServiceScope) || "exterior",
    leadSource: (body.leadSource as LeadSource) || "inbound",
    propertyKind: (body.propertyKind as PropertyKind) || "house",
    sqft: body.sqft != null ? Number(body.sqft) : undefined,
    bedrooms: body.bedrooms != null ? Number(body.bedrooms) : undefined,
    bathrooms: body.bathrooms != null ? Number(body.bathrooms) : undefined,
    stories: body.stories != null ? Number(body.stories) : undefined,
    quotedPrice: Number(body.quotedPrice ?? body.total ?? 0),
    bandLow: body.bandLow != null ? Number(body.bandLow) : undefined,
    bandHigh: body.bandHigh != null ? Number(body.bandHigh) : undefined,
    confidenceScore: body.confidenceScore != null ? Number(body.confidenceScore) : undefined,
    modelVersion: body.modelVersion ? String(body.modelVersion) : undefined,
    customerName: body.customerName ? String(body.customerName) : undefined,
    customerPhone: body.customerPhone ? String(body.customerPhone) : undefined,
    payload: body.payload,
  };

  if (!entry.quotedPrice || entry.quotedPrice <= 0) {
    return NextResponse.json({ error: "quotedPrice required" }, { status: 400 });
  }

  await saveOfficeLogEntry(entry);
  // Mirror into estimates so Corrections can set actual price → correction-log.
  await saveEstimate(officeLogToSavedEstimate(entry));
  revalidatePath("/corrections");
  revalidatePath("/history");
  revalidatePath("/office-log");
  return NextResponse.json({ ok: true, entry });
}
