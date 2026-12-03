"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type {
  EstimatePredictionResult,
  LeadSource,
  PropertyAddress,
  PropertyLookupResult,
  ServiceScope,
} from "@/lib/types";
import AddressAutocomplete from "@/components/AddressAutocomplete";
import BrandLogo from "@/components/BrandLogo";
import LogoutButton from "@/components/LogoutButton";
import OsmMapPreview from "@/components/OsmMapPreview";
import QuoteDerivationPanel from "@/components/QuoteDerivationPanel";
import { composeFormattedAddress, formatAddress } from "@/lib/address";
import { propertyKindLabel, type PropertyKind } from "@/lib/property-kind";

const LEADS: { value: LeadSource; label: string }[] = [
  { value: "angi", label: "Angi" },
  { value: "lsa", label: "Google LSA" },
  { value: "inbound", label: "Inbound call" },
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

function parseStoriesInput(value: string, fallback = 2): number {
  const n = parseOptionalInt(value) ?? fallback;
  return Math.min(3, Math.max(1, n));
}

function scopeLabel(scope: ServiceScope): string {
  if (scope === "exterior") return "Exterior only";
  if (scope === "interior") return "Interior only";
  return "Both";
}

export default function EstimateWorkspace({ authDisabled = false }: { authDisabled?: boolean }) {
  const [streetInput, setStreetInput] = useState("");
  const [cityInput, setCityInput] = useState("");
  const [zipInput, setZipInput] = useState("");
  const [propertyKind, setPropertyKind] = useState<PropertyKind>("house");
  const [propertyAddress, setPropertyAddress] = useState<PropertyAddress | undefined>();
  const [propertyLookup, setPropertyLookup] = useState<PropertyLookupResult | null>(null);
  const [lookupLoading, setLookupLoading] = useState(false);
  const [leadSource, setLeadSource] = useState<LeadSource>("angi");
  const [scope, setScope] = useState<ServiceScope>("exterior");
  const [sqftInput, setSqftInput] = useState("");
  const [bedsInput, setBedsInput] = useState("");
  const [bathsInput, setBathsInput] = useState("");
  const [storiesInput, setStoriesInput] = useState("2");
  const [prediction, setPrediction] = useState<EstimatePredictionResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState("");
  const [skipAddress, setSkipAddress] = useState(false);
  const [showDerivation, setShowDerivation] = useState(false);

  useEffect(() => {
    const p = propertyLookup?.property;
    if (!p) return;
    if (p.sqft) setSqftInput(String(p.sqft));
    if (p.bedrooms != null) setBedsInput(String(p.bedrooms));
    if (p.bathrooms != null) setBathsInput(String(p.bathrooms));
    if (p.stories != null) setStoriesInput(String(p.stories));
  }, [propertyLookup]);

  function currentAddressObject(): PropertyAddress | undefined {
    if (propertyAddress) {
      return {
        ...propertyAddress,
        street: streetInput || propertyAddress.street,
        city: cityInput || propertyAddress.city,
        zip: zipInput || propertyAddress.zip,
        state: "CA",
        formatted: composeFormattedAddress({
          ...propertyAddress,
          street: streetInput || propertyAddress.street,
          city: cityInput || propertyAddress.city,
          zip: zipInput || propertyAddress.zip,
          state: "CA",
        }),
      };
    }
    if (!streetInput.trim()) return undefined;
    return {
      street: streetInput.trim(),
      city: cityInput.trim() || undefined,
      zip: zipInput.trim() || undefined,
      state: "CA",
      formatted: composeFormattedAddress({
        formatted: "",
        street: streetInput.trim(),
        city: cityInput.trim(),
        zip: zipInput.trim(),
        state: "CA",
      }),
    };
  }

  function buildPropertyInput() {
    const sqft = parseOptionalInt(sqftInput) ?? propertyLookup?.property?.sqft ?? 2000;
    const bedrooms = parseOptionalInt(bedsInput) ?? propertyLookup?.property?.bedrooms ?? 3;
    const bathrooms = parseOptionalInt(bathsInput) ?? propertyLookup?.property?.bathrooms ?? 2;
    const stories = parseStoriesInput(storiesInput, propertyLookup?.property?.stories ?? 2);
    return {
      sqft,
      stories,
      bedrooms,
      bathrooms,
      propertyType: propertyLookup?.property?.propertyType ?? propertyKindLabel(propertyKind),
      address: skipAddress ? undefined : currentAddressObject(),
    };
  }

  function enableSkipAddress() {
    setSkipAddress(true);
    setPrediction(null);
    setMessage("");
  }

  function disableSkipAddress() {
    setSkipAddress(false);
    setPrediction(null);
    setMessage("");
  }

  async function lookupProperty(address: PropertyAddress, kindOverride?: PropertyKind) {
    const kind = kindOverride ?? propertyKind;
    setPropertyAddress(address);
    setStreetInput(address.street ?? address.formatted.split(",")[0]?.trim() ?? "");
    setCityInput(address.city ?? "");
    setZipInput(address.zip ?? "");
    setLookupLoading(true);
    setPropertyLookup(null);
    try {
      const res = await fetch("/api/property", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ address, propertyKind: kind }),
      });
      const result = (await res.json()) as PropertyLookupResult;
      setPropertyLookup(result);
    } catch {
      setPropertyLookup({
        found: false,
        residential: true,
        source: "none",
        message: "Property lookup failed. Enter sqft, beds, and baths manually.",
      });
    } finally {
      setLookupLoading(false);
    }
  }

  function resetAddressDerivedState() {
    setPropertyLookup(null);
    setPrediction(null);
  }

  function handleStreetChange(text: string) {
    setStreetInput(text);
    if (propertyAddress && text !== (propertyAddress.street ?? propertyAddress.formatted)) {
      setPropertyAddress(undefined);
      resetAddressDerivedState();
    }
  }

  function handleCityChange(text: string) {
    setCityInput(text);
    resetAddressDerivedState();
  }

  function handleZipChange(text: string) {
    setZipInput(text);
    resetAddressDerivedState();
  }

  const handleParsedFields = useCallback((fields: { city?: string; zip?: string }) => {
    if (fields.city) setCityInput(fields.city);
    if (fields.zip) setZipInput(fields.zip);
  }, []);

  async function tryGeocodeFromFields() {
    if (skipAddress || lookupLoading) return;
    const street = streetInput.trim();
    const city = cityInput.trim();
    const zip = zipInput.trim();
    if (!street || !city) return;
    if (propertyAddress?.lat != null && propertyAddress?.lng != null) return;

    try {
      const params = new URLSearchParams({ q: street, city });
      if (zip) params.set("zip", zip);
      const res = await fetch(`/api/geocode/photon?${params}`);
      const results = (await res.json()) as { label: string; address: PropertyAddress }[];
      const best =
        results.find((r) => r.address.lat != null && r.address.lng != null) ?? results[0];
      if (!best?.address) return;

      const addr: PropertyAddress = {
        ...best.address,
        street: best.address.street ?? street,
        city: best.address.city ?? city,
        zip: best.address.zip ?? (zip.slice(0, 5) || undefined),
        state: "CA",
        formatted: best.label,
      };
      await lookupProperty(addr);
    } catch {
      // Manual entry still works without map coords
    }
  }

  async function calculate() {
    if (!skipAddress && !streetInput.trim()) {
      setMessage("Enter street address first, or use Skip address to test with inputs only.");
      return;
    }
    if (!parseOptionalInt(sqftInput)) {
      setMessage("Enter square footage to calculate.");
      return;
    }

    setLoading(true);
    setMessage("");
    setShowDerivation(false);
    try {
      let lookup = propertyLookup;
      if (!skipAddress) {
        const selectedAddress = currentAddressObject();
        if (!selectedAddress?.formatted) {
          throw new Error("Address is incomplete");
        }
        if (!lookup?.property) {
          const lookupRes = await fetch("/api/property", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ address: selectedAddress, propertyKind }),
          });
          if (lookupRes.ok) {
            lookup = (await lookupRes.json()) as PropertyLookupResult;
            setPropertyLookup(lookup);
          }
        }
      }

      const property = buildPropertyInput();
      const userProvidedSqft = skipAddress || Boolean(parseOptionalInt(sqftInput));

      const predictRes = await fetch("/api/estimate/predict", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          property,
          leadSource,
          scope,
          propertyKind,
          confidencePenalty: skipAddress ? 0.15 : undefined,
          userProvidedSqft,
          parcelFound: lookup?.found ?? false,
        }),
      });
      if (!predictRes.ok) throw new Error("Prediction failed");
      const predict = (await predictRes.json()) as EstimatePredictionResult;
      setPrediction(predict);
      setShowDerivation(true);
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Error calculating");
    } finally {
      setLoading(false);
    }
  }

  const selectedAddress = currentAddressObject();
  const mapLat = selectedAddress?.lat ?? propertyAddress?.lat;
  const mapLng = selectedAddress?.lng ?? propertyAddress?.lng;

  const quoteText = useMemo(() => {
    if (!prediction) return "";
    const addr = formatAddress(selectedAddress);
    const scopeLabelText = scopeLabel(scope);
    const lines = [
      "Blue Ocean Window Cleaning",
      skipAddress ? "" : addr ? addr : "",
      `${scopeLabelText}: $${prediction.price.recommended.toFixed(0)}`,
    ];
    return lines.filter(Boolean).join("\n");
  }, [prediction, selectedAddress, scope, skipAddress]);

  async function copyQuote() {
    if (!quoteText) return;
    await navigator.clipboard.writeText(quoteText);
    setMessage("Quote copied to clipboard");
  }

  async function saveQuote() {
    if (!prediction) return;
    await fetch("/api/estimates", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        quoteSource: "ml",
        total: prediction.price.recommended,
        leadSource,
        address: skipAddress ? "Input test (no address)" : formatAddress(selectedAddress),
        confidenceScore: prediction.confidenceScore,
        modelVersion: prediction.price.modelVersion,
        payload: prediction,
      }),
    });
    setMessage("Quote saved");
  }

  return (
    <div className="min-h-screen bg-bowc-page">
      <header className="bg-bowc-surface border-b border-bowc-border shadow-bowc sticky top-0 z-40">
        <div className="max-w-7xl mx-auto px-4 md:px-6 py-3 flex flex-wrap items-center justify-between gap-4">
          <BrandLogo size="sm" />
          <nav className="flex flex-wrap items-center gap-4 text-sm">
            <a href="/corrections" className="bowc-link">
              Corrections
            </a>
            <a href="/office-log" className="bowc-link">
              Office log
            </a>
            <a href="/history" className="bowc-link">
              History
            </a>
            {!authDisabled && <LogoutButton />}
          </nav>
        </div>
      </header>

      <div className="max-w-7xl mx-auto p-4 md:p-6 space-y-4">
      <div className="grid lg:grid-cols-3 gap-4">
        <section className="lg:col-span-2 bowc-card p-4 space-y-4">
          <div className="grid md:grid-cols-2 gap-3">
              <label className="block md:col-span-2">
                <FieldLabel>Lead source</FieldLabel>
                <select
                  value={leadSource}
                  onChange={(e) => setLeadSource(e.target.value as LeadSource)}
                  className="bowc-input"
                >
                  {LEADS.map((l) => (
                    <option key={l.value} value={l.value}>
                      {l.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block md:col-span-2">
                <FieldLabel>Property type</FieldLabel>
                <select
                  value={propertyKind}
                  onChange={(e) => {
                    const kind = e.target.value as PropertyKind;
                    setPropertyKind(kind);
                    setPrediction(null);
                    const addr = currentAddressObject();
                    if (addr?.formatted) lookupProperty(addr, kind);
                  }}
                  className="bowc-input"
                >
                  <option value="house">House</option>
                  <option value="townhome">Townhome</option>
                  <option value="condo">Condo</option>
                  <option value="apartment">Apartment</option>
                </select>
                {propertyLookup?.assessorPropertyType &&
                  propertyLookup.suggestedPropertyKind &&
                  propertyLookup.suggestedPropertyKind !== propertyKind && (
                    <button
                      type="button"
                      className="text-xs text-bowc-primary-dark underline mt-1"
                      onClick={() => {
                        const kind = propertyLookup.suggestedPropertyKind!;
                        setPropertyKind(kind);
                        setPrediction(null);
                        const addr = currentAddressObject();
                        if (addr?.formatted) lookupProperty(addr, kind);
                      }}
                    >
                      Use {propertyKindLabel(propertyLookup.suggestedPropertyKind)}
                    </button>
                  )}
              </label>
              {!skipAddress ? (
                <>
                  <label className="block md:col-span-2">
                    <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
                      <FieldLabel>Street address</FieldLabel>
                      <button
                        type="button"
                        onClick={enableSkipAddress}
                        className="text-xs text-bowc-primary-dark font-medium underline"
                      >
                        Skip address
                      </button>
                    </div>
                    <AddressAutocomplete
                      value={streetInput}
                      onChange={handleStreetChange}
                      onPlaceSelected={lookupProperty}
                      onParsedFields={handleParsedFields}
                      city={cityInput}
                      zip={zipInput}
                      disabled={lookupLoading}
                    />
                    {lookupLoading && (
                      <p className="text-xs text-bowc-muted mt-1">Looking up…</p>
                    )}
                    {propertyLookup?.message && !lookupLoading && !propertyLookup.found && (
                      <p className="text-xs text-amber-700 mt-1">{propertyLookup.message}</p>
                    )}
                  </label>
                  <label className="block">
                    <FieldLabel>City</FieldLabel>
                    <input
                      value={cityInput}
                      onChange={(e) => handleCityChange(e.target.value)}
                      onBlur={() => void tryGeocodeFromFields()}
                      placeholder="San Diego"
                      className="bowc-input"
                    />
                  </label>
                  <label className="block">
                    <FieldLabel>Zip code</FieldLabel>
                    <input
                      value={zipInput}
                      onChange={(e) => handleZipChange(e.target.value)}
                      onBlur={() => void tryGeocodeFromFields()}
                      placeholder="92101"
                      inputMode="numeric"
                      className="bowc-input"
                    />
                  </label>
                </>
              ) : (
                <div className="md:col-span-2">
                  <button
                    type="button"
                    onClick={disableSkipAddress}
                    className="text-sm text-bowc-primary-dark font-medium underline"
                  >
                    Add address
                  </button>
                </div>
              )}
            </div>

            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mt-4">
              <label className="block">
                <FieldLabel>Square feet</FieldLabel>
                <input
                  type="number"
                  min={500}
                  value={sqftInput}
                  onChange={(e) => {
                    setSqftInput(e.target.value);
                    setPrediction(null);
                  }}
                  placeholder="e.g. 2200"
                  className="bowc-input text-lg font-semibold text-bowc-heading"
                />
              </label>
              <label className="block">
                <FieldLabel>Bedrooms</FieldLabel>
                <input
                  type="number"
                  min={1}
                  max={10}
                  value={bedsInput}
                  onChange={(e) => {
                    setBedsInput(e.target.value);
                    setPrediction(null);
                  }}
                  placeholder="4"
                  className="bowc-input text-lg font-semibold text-bowc-heading"
                />
              </label>
              <label className="block">
                <FieldLabel>Bathrooms</FieldLabel>
                <input
                  type="number"
                  min={1}
                  max={10}
                  step={0.5}
                  value={bathsInput}
                  onChange={(e) => {
                    setBathsInput(e.target.value);
                    setPrediction(null);
                  }}
                  placeholder="3"
                  className="bowc-input text-lg font-semibold text-bowc-heading"
                />
              </label>
              <label className="block">
                <FieldLabel>Stories</FieldLabel>
                <input
                  type="number"
                  min={1}
                  max={3}
                  value={storiesInput}
                  onChange={(e) => {
                    setStoriesInput(e.target.value);
                    setPrediction(null);
                  }}
                  placeholder="2"
                  className="bowc-input text-lg font-semibold text-bowc-heading"
                />
              </label>
            </div>

            <label className="block mt-2 max-w-md">
              <FieldLabel>Scope</FieldLabel>
              <select
                value={scope}
                onChange={(e) => {
                  setScope(e.target.value as ServiceScope);
                  setPrediction(null);
                }}
                className="bowc-input text-lg font-semibold text-bowc-heading"
              >
                <option value="exterior">Exterior</option>
                <option value="interior">Interior</option>
                <option value="interior_exterior">Both</option>
              </select>
            </label>

          <button
            type="button"
            onClick={calculate}
            disabled={loading}
            className="w-full bowc-btn-primary py-3 disabled:opacity-50"
          >
            {loading ? "Calculating…" : "Get estimate"}
          </button>
          {message && <p className="text-sm text-bowc-primary-dark">{message}</p>}
        </section>

        <div className="space-y-4">
          {!skipAddress && (
            <section className="bowc-card p-4">
              <h2 className="bowc-section-title mb-2">Map</h2>
              <OsmMapPreview lat={mapLat} lng={mapLng} />
            </section>
          )}

          <section className="bg-bowc-tint border border-bowc-tint-border rounded-bowc-lg shadow-bowc p-4 lg:sticky lg:top-24">
            <h2 className="bowc-section-title mb-2">Estimate</h2>
            {!prediction ? (
              <p className="text-bowc-muted text-sm">Enter details and click Get estimate.</p>
            ) : (
              <div className="space-y-3">
                <p className="text-4xl font-bold text-bowc-heading">${prediction.price.recommended.toFixed(0)}</p>
                <p className="text-sm text-bowc-muted">
                  ${prediction.price.band.low.toFixed(0)} – ${prediction.price.band.high.toFixed(0)}
                </p>
                <p className="text-xs text-bowc-muted">Confidence {prediction.confidenceScore}%</p>
                {showDerivation && <QuoteDerivationPanel prediction={prediction} />}
                <div className="flex flex-wrap gap-2 pt-2">
                  <button type="button" onClick={copyQuote} className="bowc-btn-primary text-sm">
                    Copy
                  </button>
                  <button type="button" onClick={saveQuote} className="bowc-btn-secondary text-sm">
                    Save
                  </button>
                </div>
              </div>
            )}
          </section>
        </div>
      </div>
      </div>
    </div>
  );
}
