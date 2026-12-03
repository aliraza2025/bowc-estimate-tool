import { NextResponse } from "next/server";
import { getCachedProperty, setCachedProperty } from "@/lib/property-cache";
import { applyHomeKindToResult, lookupSanDiegoParcel } from "@/lib/sandiego-parcels";
import type { PropertyKind } from "@/lib/property-kind";
import type { PropertyAddress, PropertyLookupResult } from "@/lib/types";

export async function POST(request: Request) {
  const body = (await request.json()) as {
    address?: PropertyAddress;
    homeKind?: PropertyKind;
    propertyKind?: PropertyKind;
  };
  const address = body.address;
  const propertyKind = body.propertyKind ?? body.homeKind;

  if (!address?.formatted?.trim()) {
    return NextResponse.json({ error: "address.formatted required" }, { status: 400 });
  }

  const cacheKey = `${address.formatted}|${propertyKind ?? ""}`;
  const cached = await getCachedProperty(cacheKey);
  if (cached) {
    return NextResponse.json({ ...cached, source: "cache" } satisfies PropertyLookupResult);
  }

  let result = await lookupSanDiegoParcel(address, propertyKind);
  result = applyHomeKindToResult(result, propertyKind);

  if (result.found) {
    await setCachedProperty(cacheKey, result);
  }

  return NextResponse.json(result);
}
