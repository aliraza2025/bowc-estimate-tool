import { NextResponse } from "next/server";
import { lookupSanDiegoParcel } from "@/lib/sandiego-parcels";
import { predictEstimate } from "@/lib/predictor";
import type { PropertyKind } from "@/lib/property-kind";
import type { LeadSource, PropertyAddress, PropertyInput, ServiceScope } from "@/lib/types";

interface PredictRequestBody {
  address?: PropertyAddress;
  property?: PropertyInput;
  leadSource?: LeadSource;
  scope?: ServiceScope;
  homeKind?: PropertyKind;
  propertyKind?: PropertyKind;
  confidencePenalty?: number;
  userProvidedSqft?: boolean;
  parcelFound?: boolean;
}

export async function POST(request: Request) {
  const body = (await request.json()) as PredictRequestBody;
  const leadSource = body.leadSource ?? "inbound";
  const scope = body.scope ?? "exterior";
  const propertyKind = body.propertyKind ?? body.homeKind;

  let property = body.property;
  let warnings: string[] = [];
  let confidencePenalty = body.confidencePenalty ?? 0;
  let parcelFound = body.parcelFound ?? false;

  if (!property && body.address?.formatted) {
    const lookup = await lookupSanDiegoParcel(body.address, propertyKind);
    property = lookup.property;
    warnings = lookup.warnings ?? [];
    confidencePenalty = lookup.completeness?.confidencePenalty ?? 0;
    parcelFound = lookup.found;
  }

  if (!property) {
    return NextResponse.json(
      { error: "address or property is required for prediction" },
      { status: 400 },
    );
  }

  const result = predictEstimate({
    property,
    leadSource,
    scope,
    confidencePenalty,
    warnings,
    propertyKind,
    parcelFound,
    userProvidedSqft: body.userProvidedSqft,
    serviceAddress:
      body.property?.address?.formatted ??
      body.property?.address?.street ??
      body.address?.formatted ??
      body.address?.street,
  });

  return NextResponse.json(result);
}
