"use client";

import { useEffect, useRef } from "react";

export default function OsmMapPreview({ lat, lng }: { lat?: number; lng?: number }) {
  const mapRef = useRef<HTMLDivElement>(null);
  const mapInstance = useRef<{ remove: () => void } | null>(null);

  useEffect(() => {
    if (!lat || !lng || !mapRef.current) return;

    let cancelled = false;

    async function init() {
      const L = await import("leaflet");
      const latitude = lat!;
      const longitude = lng!;

      if (cancelled || !mapRef.current) return;

      if (mapInstance.current) {
        mapInstance.current.remove();
        mapInstance.current = null;
      }

      const map = L.map(mapRef.current).setView([latitude, longitude], 17);
      L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
        attribution: "&copy; OpenStreetMap",
        maxZoom: 19,
      }).addTo(map);

      L.circleMarker([latitude, longitude], {
        radius: 8,
        color: "#0077b6",
        fillColor: "#00aeef",
        fillOpacity: 0.9,
      }).addTo(map);

      mapInstance.current = map;
    }

    init().catch(() => undefined);

    return () => {
      cancelled = true;
      if (mapInstance.current) {
        mapInstance.current.remove();
        mapInstance.current = null;
      }
    };
  }, [lat, lng]);

  if (!lat || !lng) {
    return <div className="bowc-map-placeholder">Pick an address to show map</div>;
  }

  return <div className="bowc-map-frame" ref={mapRef} />;
}
