import { revalidatePath } from "next/cache";
import { NextResponse } from "next/server";
import { applyCorrectionsToModel } from "@/lib/apply-corrections";
import { syncCorrectionLogFromEstimates } from "@/lib/correction-log";
import { getEstimate, listEstimates, updateEstimate } from "@/lib/estimates-store";
import type { SavedEstimate } from "@/lib/types";

type RouteContext = { params: Promise<{ id: string }> };

export async function PATCH(request: Request, context: RouteContext) {
  const { id } = await context.params;
  const body = (await request.json()) as {
    actualFinalPrice?: number;
    actualHours?: number;
    correctionNotes?: string;
    applyModel?: boolean;
  };

  const existing = await getEstimate(id);
  if (!existing) {
    return NextResponse.json({ error: "Estimate not found" }, { status: 404 });
  }

  const actualFinalPrice =
    body.actualFinalPrice != null ? Number(body.actualFinalPrice) : existing.actualFinalPrice;
  const actualHours = body.actualHours != null ? Number(body.actualHours) : existing.actualHours;
  const priceChanged =
    body.actualFinalPrice != null &&
    Number.isFinite(actualFinalPrice) &&
    actualFinalPrice !== existing.actualFinalPrice;

  if (actualFinalPrice != null && (!Number.isFinite(actualFinalPrice) || actualFinalPrice <= 0)) {
    return NextResponse.json({ error: "actualFinalPrice must be a positive number" }, { status: 400 });
  }

  const patch: Partial<SavedEstimate> = {
    correctionNotes: body.correctionNotes ?? existing.correctionNotes,
  };

  if (actualFinalPrice != null) {
    patch.actualFinalPrice = actualFinalPrice;
    patch.correctedAt = new Date().toISOString();
    patch.correctionErrorPct =
      Math.round((Math.abs(existing.total - actualFinalPrice) / actualFinalPrice) * 1000) / 10;
  }
  if (actualHours != null && Number.isFinite(actualHours)) {
    patch.actualHours = actualHours;
    patch.correctedAt = new Date().toISOString();
  }

  let updated = await updateEstimate(id, patch);
  if (!updated) {
    return NextResponse.json({ error: "Update failed" }, { status: 500 });
  }

  await syncCorrectionLogFromEstimates(await listEstimates());

  let modelApplied = false;
  let modelError: string | undefined;

  if (priceChanged && body.applyModel !== false) {
    const result = await applyCorrectionsToModel();
    modelApplied = result.ok;
    modelError = result.error;
    if (result.ok) {
      updated =
        (await updateEstimate(id, {
          modelAppliedAt: new Date().toISOString(),
        })) ?? updated;
    }
  }

  revalidatePath("/history");
  revalidatePath("/corrections");

  return NextResponse.json({
    ...updated,
    _meta: { modelApplied, modelError },
  });
}