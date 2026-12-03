"use client";

import { useEffect, useRef, useState } from "react";
import { parseAddressInput } from "@/lib/address-parse";
import type { PropertyAddress } from "@/lib/types";

export default function AddressAutocomplete({
  value,
  onChange,
  onPlaceSelected,
  onParsedFields,
  city,
  zip,
  disabled,
}: {
  value: string;
  onChange: (text: string) => void;
  onPlaceSelected: (address: PropertyAddress) => void;
  onParsedFields?: (fields: { city?: string; zip?: string }) => void;
  city?: string;
  zip?: string;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [suggestions, setSuggestions] = useState<{ label: string; address: PropertyAddress }[]>([]);
  const [loading, setLoading] = useState(false);
  const [empty, setEmpty] = useState(false);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (value.trim().length < 3) {
      setSuggestions([]);
      setEmpty(false);
      return;
    }

    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(async () => {
      setLoading(true);
      setEmpty(false);
      try {
        const parsed = parseAddressInput(value);
        if (onParsedFields && (parsed.city || parsed.zip)) {
          onParsedFields({ city: parsed.city, zip: parsed.zip });
        }

        const params = new URLSearchParams({ q: value });
        const searchCity = city || parsed.city;
        const searchZip = zip || parsed.zip;
        if (searchCity) params.set("city", searchCity);
        if (searchZip) params.set("zip", searchZip);

        const res = await fetch(`/api/geocode/photon?${params}`);
        if (!res.ok) {
          setSuggestions([]);
          setOpen(false);
          setEmpty(true);
          return;
        }
        const results = (await res.json()) as { label: string; address: PropertyAddress }[];
        if (!Array.isArray(results)) {
          setSuggestions([]);
          setOpen(false);
          setEmpty(true);
          return;
        }
        setSuggestions(results);
        setOpen(results.length > 0);
        setEmpty(results.length === 0);
      } finally {
        setLoading(false);
      }
    }, 280);

    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, [value, city, zip, onParsedFields]);

  function pickSuggestion(item: { label: string; address: PropertyAddress }) {
    const enriched = item.address;
    const street = enriched.street ?? value.split(",")[0]?.trim() ?? value;
    onChange(street);
    if (onParsedFields) {
      onParsedFields({ city: enriched.city, zip: enriched.zip });
    }
    onPlaceSelected({
      ...enriched,
      street,
      formatted: item.label,
    });
    setOpen(false);
    setSuggestions([]);
    setEmpty(false);
  }

  return (
    <div className="relative">
      <input
        value={value}
        onChange={(e) => {
          onChange(e.target.value);
          setOpen(true);
        }}
        onFocus={() => suggestions.length > 0 && setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        placeholder="123 Main St"
        disabled={disabled}
        autoComplete="street-address"
        className="bowc-input"
      />
      {loading && <p className="text-xs text-bowc-muted mt-1">Searching…</p>}
      {!loading && !empty && (
        <p className="text-xs text-bowc-muted mt-1">
          Type address or pick a suggestion.
        </p>
      )}
      {!loading && empty && (
        <p className="text-xs text-amber-700 mt-1">
          No match found — enter street number + city + zip below, then tab out to look up.
        </p>
      )}
      {open && suggestions.length > 0 && (
        <ul className="absolute z-20 mt-1 w-full bg-white border border-bowc-border rounded-bowc shadow-lg max-h-48 overflow-auto">
          {suggestions.map((item, idx) => (
            <li key={`${item.label}-${item.address.lat ?? "p"}-${idx}`}>
              <button
                type="button"
                className="w-full text-left px-3 py-2 text-sm hover:bg-bowc-page"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => pickSuggestion(item)}
              >
                {item.label}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
