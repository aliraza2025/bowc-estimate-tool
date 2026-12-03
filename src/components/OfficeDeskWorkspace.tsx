"use client";

import { useEffect, useMemo, useState } from "react";
import BrandLogo from "@/components/BrandLogo";
import type { EstimatePredictionResult, LeadSource, ServiceScope } from "@/lib/types";
import { propertyKindLabel, type PropertyKind } from "@/lib/property-kind";

const LEADS: { value: LeadSource; label: string }[] = [
  { value: "inbound", label: "Inbound call" },
  { value: "angi", label: "Angi" },
  { value: "lsa", label: "Google LSA" },
  { value: "referral", label: "Referral" },
  { value: "other", label: "Other" },
];

function FieldLabel({ children }: { children: React.ReactNode }) {
  return <span className="block text-sm font-medium text-bowc-heading mb-1">{children}</span>;
}

function parseOptionalInt(value: string): number | undefined {
  const n = Number.parseInt(value, 10);
  return Number.isFinite(n) && n > 0 ? n : undefined;
}

function scopeLabel(scope: ServiceScope): string {
  if (scope === "exterior") return "Exterior only";
  if (scope === "interior") return "Interior only";
  return "Both";
}

export default function OfficeDeskWorkspace({ authDisabled = false }: { authDisabled?: boolean }) {
  const [street, setStreet] = useState("");
  const [city, setCity] = useState("San Diego");
  const [zip, setZip] = useState("");
  const [customerName, setCustomerName] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [propertyKind, setPropertyKind] = useState<PropertyKind>("house");
  const [leadSource, setLeadSource] = useState<LeadSource>("inbound");
  const [scope, setScope] = useState<ServiceScope>("exterior");
  const [sqftInput, setSqftInput] = useState("");
  const [bedsInput, setBedsInput] = useState("3");
  const [bathsInput, setBathsInput] = useState("2");
  const [storiesInput, setStoriesInput] = useState("2");
  const [prediction, setPrediction] = useState<EstimatePredictionResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState("");

  // Heartbeat so main office can see if desk is actively being used.
  useEffect(() => {
    const ping = () => {
      fetch("/api/usage", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ role: "desk", type: "heartbeat" }),
      }).catch(() => {});
    };
    ping();
    const id = setInterval(ping, 45_000);
    return () => clearInterval(id);
  }, []);

  const formattedAddress = useMemo(() => {
    return [street.trim(), city.trim(), "CA", zip.trim()].filter(Boolean).join(", ");
  }, [street, city, zip]);

  const quoteText = useMemo(() => {
    if (!prediction?.scopePrices) return "";
    return [
      "Blue Ocean Window Cleaning",
      formattedAddress,
      `Exterior only: $${prediction.scopePrices.exterior.toFixed(0)}`,
      `Both: $${prediction.scopePrices.both.toFixed(0)}`,
      scope === "interior"
        ? `Interior only: $${prediction.scopePrices.interior.toFixed(0)}`
        : null,
      `Selected (${scopeLabel(scope)}): $${prediction.price.recommended.toFixed(0)}`,
    ]
      .filter(Boolean)
      .join("\n");
  }, [prediction, formattedAddress, scope]);

  async function calculate() {
    setMessage("");
    setPrediction(null);
    if (!street.trim() || !sqftInput.trim()) {
      setMessage("Street address and sqft are required");
      return;
    }
    const sqft = parseOptionalInt(sqftInput);
    if (!sqft) {
      setMessage("Enter a valid sqft");
      return;
    }

    setLoading(true);
    try {
      const property = {
        sqft,
        stories: Math.min(3, Math.max(1, parseOptionalInt(storiesInput) ?? 2)),
        bedrooms: parseOptionalInt(bedsInput) ?? 3,
        bathrooms: parseOptionalInt(bathsInput) ?? 2,
        propertyType: propertyKindLabel(propertyKind),
        address: {
          street: street.trim(),
          city: city.trim() || undefined,
          zip: zip.trim() || undefined,
          state: "CA",
          formatted: formattedAddress,
        },
      };

      const res = await fetch("/api/estimate/predict", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          property,
          leadSource,
          scope,
          propertyKind,
          userProvidedSqft: true,
          parcelFound: false,
        }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        setMessage(err.error || `Predict failed (${res.status})`);
        return;
      }
      const result = (await res.json()) as EstimatePredictionResult;
      setPrediction(result);

      // Always log every desk quote for main-office review.
      await fetch("/api/office-log", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          address: formattedAddress,
          street: street.trim(),
          city: city.trim(),
          zip: zip.trim(),
          scope,
          leadSource,
          propertyKind,
          sqft,
          bedrooms: property.bedrooms,
          bathrooms: property.bathrooms,
          stories: property.stories,
          quotedPrice: result.price.recommended,
          bandLow: result.price.band.low,
          bandHigh: result.price.band.high,
          confidenceScore: result.confidenceScore,
          modelVersion: result.price.modelVersion,
          customerName: customerName.trim() || undefined,
          customerPhone: customerPhone.trim() || undefined,
          payload: result,
        }),
      });
      await fetch("/api/usage", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          role: "desk",
          type: "quote",
          detail: `${scope} $${result.price.recommended.toFixed(0)}`,
        }),
      }).catch(() => {});
      setMessage("Quote calculated and logged");
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Something went wrong");
    } finally {
      setLoading(false);
    }
  }

  async function copyQuote() {
    if (!quoteText) return;
    await navigator.clipboard.writeText(quoteText);
    setMessage("Quote copied");
  }

  return (
    <div className="min-h-screen bg-bowc-page">
      <header className="bg-bowc-surface border-b border-bowc-border shadow-bowc sticky top-0 z-40">
        <div className="max-w-3xl mx-auto px-4 md:px-6 py-3 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <BrandLogo size="sm" linkable={false} />
            <span className="text-sm font-medium text-bowc-heading">Office desk</span>
          </div>
          {!authDisabled && (
            <button
              type="button"
              className="text-bowc-muted hover:text-bowc-slate text-sm"
              onClick={async () => {
                await fetch("/api/auth?role=desk", { method: "DELETE" });
                window.location.href = "/office/login";
              }}
            >
              Logout
            </button>
          )}
        </div>
      </header>

      <div className="max-w-3xl mx-auto p-4 md:p-6 space-y-4">
        <section className="bowc-card p-4 space-y-4">
          <p className="text-sm text-bowc-muted">
            Manual address entry only. Every quote is saved to the office log for review on the main
            estimate tool.
          </p>

          <div className="grid md:grid-cols-2 gap-3">
            <label className="block md:col-span-2">
              <FieldLabel>Street address</FieldLabel>
              <input
                className="bowc-input"
                value={street}
                onChange={(e) => setStreet(e.target.value)}
                placeholder="123 Main St"
                autoComplete="off"
              />
            </label>
            <label className="block">
              <FieldLabel>City</FieldLabel>
              <input className="bowc-input" value={city} onChange={(e) => setCity(e.target.value)} />
            </label>
            <label className="block">
              <FieldLabel>ZIP</FieldLabel>
              <input className="bowc-input" value={zip} onChange={(e) => setZip(e.target.value)} />
            </label>
            <label className="block">
              <FieldLabel>Customer name (optional)</FieldLabel>
              <input
                className="bowc-input"
                value={customerName}
                onChange={(e) => setCustomerName(e.target.value)}
              />
            </label>
            <label className="block">
              <FieldLabel>Phone (optional)</FieldLabel>
              <input
                className="bowc-input"
                value={customerPhone}
                onChange={(e) => setCustomerPhone(e.target.value)}
              />
            </label>
            <label className="block">
              <FieldLabel>Lead source</FieldLabel>
              <select
                className="bowc-input"
                value={leadSource}
                onChange={(e) => setLeadSource(e.target.value as LeadSource)}
              >
                {LEADS.map((l) => (
                  <option key={l.value} value={l.value}>
                    {l.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              <FieldLabel>Property type</FieldLabel>
              <select
                className="bowc-input"
                value={propertyKind}
                onChange={(e) => setPropertyKind(e.target.value as PropertyKind)}
              >
                <option value="house">House</option>
                <option value="townhome">Townhome</option>
                <option value="condo">Condo</option>
                <option value="apartment">Apartment</option>
              </select>
            </label>
            <label className="block">
              <FieldLabel>Scope</FieldLabel>
              <select
                className="bowc-input"
                value={scope}
                onChange={(e) => setScope(e.target.value as ServiceScope)}
              >
                <option value="exterior">Exterior only</option>
                <option value="interior">Interior only</option>
                <option value="interior_exterior">Both</option>
              </select>
            </label>
            <label className="block">
              <FieldLabel>Sqft (required)</FieldLabel>
              <input
                className="bowc-input"
                value={sqftInput}
                onChange={(e) => setSqftInput(e.target.value)}
                placeholder="2100"
                inputMode="numeric"
              />
            </label>
            <label className="block">
              <FieldLabel>Beds</FieldLabel>
              <input className="bowc-input" value={bedsInput} onChange={(e) => setBedsInput(e.target.value)} />
            </label>
            <label className="block">
              <FieldLabel>Baths</FieldLabel>
              <input className="bowc-input" value={bathsInput} onChange={(e) => setBathsInput(e.target.value)} />
            </label>
            <label className="block">
              <FieldLabel>Stories</FieldLabel>
              <select className="bowc-input" value={storiesInput} onChange={(e) => setStoriesInput(e.target.value)}>
                <option value="1">1</option>
                <option value="2">2</option>
                <option value="3">3</option>
              </select>
            </label>
          </div>

          <button type="button" className="bowc-btn-primary w-full md:w-auto" disabled={loading} onClick={calculate}>
            {loading ? "Calculating…" : "Get quote"}
          </button>
          {message && <p className="text-sm text-bowc-muted">{message}</p>}
        </section>

        {prediction && (
          <section className="bowc-card p-5 space-y-4">
            <div>
              <div className="text-sm text-bowc-muted mb-1">Selected — {scopeLabel(scope)}</div>
              <div className="text-4xl font-semibold text-bowc-heading">
                ${prediction.price.recommended.toFixed(0)}
              </div>
              <div className="text-sm text-bowc-muted mt-1">
                Range ${prediction.price.band.low.toFixed(0)} – ${prediction.price.band.high.toFixed(0)}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="rounded-lg bg-bowc-page px-3 py-3">
                <p className="text-xs font-medium text-bowc-muted uppercase tracking-wide">Exterior</p>
                <p className="text-2xl font-semibold text-bowc-heading mt-1">
                  ${prediction.scopePrices.exterior.toFixed(0)}
                </p>
              </div>
              <div className="rounded-lg bg-bowc-page px-3 py-3">
                <p className="text-xs font-medium text-bowc-muted uppercase tracking-wide">Both</p>
                <p className="text-2xl font-semibold text-bowc-heading mt-1">
                  ${prediction.scopePrices.both.toFixed(0)}
                </p>
                <p className="text-[11px] text-bowc-muted mt-1">Exterior ÷ 0.6</p>
              </div>
            </div>

            {scope === "interior" && (
              <div className="rounded-lg bg-bowc-page px-3 py-3">
                <p className="text-xs font-medium text-bowc-muted uppercase tracking-wide">Interior</p>
                <p className="text-2xl font-semibold text-bowc-heading mt-1">
                  ${prediction.scopePrices.interior.toFixed(0)}
                </p>
                <p className="text-[11px] text-bowc-muted mt-1">Both × 0.4</p>
              </div>
            )}

            <div className="flex flex-wrap gap-2 pt-1">
              <button type="button" className="bowc-btn-primary" onClick={copyQuote}>
                Copy quote
              </button>
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
