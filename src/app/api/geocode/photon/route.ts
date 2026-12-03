import { NextResponse } from "next/server";
import { searchAddressSuggestions } from "@/lib/address-search";

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const q = searchParams.get("q") ?? "";
  const city = searchParams.get("city") ?? undefined;
  const zip = searchParams.get("zip") ?? undefined;

  if (q.trim().length < 3) {
    return NextResponse.json([]);
  }

  const results = await searchAddressSuggestions(q, city, zip);
  return NextResponse.json(results);
}
