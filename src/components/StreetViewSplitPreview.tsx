"use client";

import { useEffect, useRef, useState } from "react";
import { googleMapsApiKey, loadGoogleMapsPlaces } from "@/lib/google-places";

export default function StreetViewSplitPreview({
  lat,
  lng,
}: {
  lat?: number;
  lng?: number;
}) {
  const mapRef = useRef<HTMLDivElement>(null);
  const panoRef = useRef<HTMLDivElement>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!lat || !lng) return;

    const key = googleMapsApiKey();
    if (!key) return;

    let cancelled = false;
    loadGoogleMapsPlaces()
      .then(() => {
        if (cancelled) return;
        if (!mapRef.current || !panoRef.current) return;
        if (!window.google?.maps) return;

        const center = { lat, lng };
        const map = new window.google.maps.Map(mapRef.current, {
          center,
          zoom: 16,
          mapTypeControl: false,
          streetViewControl: true,
          fullscreenControl: false,
        });

        const panorama = new window.google.maps.StreetViewPanorama(panoRef.current, {
          position: center,
          pov: { heading: 34, pitch: 10 },
        });

        map.setStreetView(panorama);
      })
      .catch((e: Error) => setError(e.message));

    return () => {
      cancelled = true;
    };
  }, [lat, lng]);

  const hasKey = Boolean(googleMapsApiKey());

  if (!hasKey) {
    return (
      <div className="text-xs text-amber-700">
        Add <code>NEXT_PUBLIC_GOOGLE_MAPS_API_KEY</code> to enable Street View preview.
      </div>
    );
  }

  if (!lat || !lng) {
    return <div className="text-xs text-[#66727d]">Pick an address to load Street View.</div>;
  }

  return (
    <div className="space-y-2">
      {error && <p className="text-xs text-red-600">{error}</p>}
      <div className="grid grid-cols-2 gap-2">
        <div className="h-56 rounded-lg overflow-hidden border border-[#cbd6df]" ref={mapRef} />
        <div className="h-56 rounded-lg overflow-hidden border border-[#cbd6df]" ref={panoRef} />
      </div>
      <p className="text-xs text-[#66727d]">
        Map + Street View preview (Google Maps). Use to sanity-check access/height for time estimates.
      </p>
    </div>
  );
}

