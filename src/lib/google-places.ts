import type { PropertyAddress } from "./types";

let loader: Promise<void> | null = null;
let extendedLoader: Promise<void> | null = null;

const EXTENDED_LIB_URL =
  "https://ajax.googleapis.com/ajax/libs/@googlemaps/extended-component-library/0.6.15/index.min.js";

export function googleMapsApiKey(): string | undefined {
  return process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY?.trim() || undefined;
}

export function loadGoogleMapsPlaces(): Promise<void> {
  const key = googleMapsApiKey();
  if (!key) return Promise.reject(new Error("NEXT_PUBLIC_GOOGLE_MAPS_API_KEY not set"));
  if (typeof window === "undefined") return Promise.reject(new Error("Google Maps loads in browser only"));
  if (window.google?.maps?.places) return Promise.resolve();

  if (!loader) {
    loader = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(key)}&libraries=places`;
      script.async = true;
      script.onload = () => resolve();
      script.onerror = () => reject(new Error("Failed to load Google Maps"));
      document.head.appendChild(script);
    });
  }

  return loader;
}

/** Google Extended Component Library (gmpx-place-picker) — matches official autocomplete sample */
export function loadExtendedComponentLibrary(): Promise<void> {
  if (typeof window === "undefined") {
    return Promise.reject(new Error("Google Maps components load in browser only"));
  }
  if (customElements.get("gmpx-place-picker")) return Promise.resolve();

  if (!extendedLoader) {
    extendedLoader = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.type = "module";
      script.src = EXTENDED_LIB_URL;
      script.onload = () => {
        customElements.whenDefined("gmpx-place-picker").then(() => resolve()).catch(reject);
      };
      script.onerror = () => reject(new Error("Failed to load Google Maps component library"));
      document.head.appendChild(script);
    });
  }

  return extendedLoader;
}

interface AddressComponent {
  longText?: string;
  shortText?: string;
  long_name?: string;
  short_name?: string;
  types?: string[];
}

interface GmpxPlace {
  id?: string;
  displayName?: string;
  formattedAddress?: string;
  location?: { lat: number; lng: number } | google.maps.LatLng;
  addressComponents?: AddressComponent[];
}

function componentText(part: AddressComponent | undefined, short: boolean): string | undefined {
  if (!part) return undefined;
  if (short) return part.shortText ?? part.short_name;
  return part.longText ?? part.long_name;
}

export function parseGmpxPlace(place: GmpxPlace): PropertyAddress {
  const components = place.addressComponents ?? [];
  const get = (type: string, short = false) => {
    const part = components.find((c) => c.types?.includes(type));
    return componentText(part, short);
  };

  const streetNumber = get("street_number");
  const route = get("route");
  const street =
    [streetNumber, route].filter(Boolean).join(" ").trim() ||
    place.displayName?.trim() ||
    undefined;
  const city =
    get("locality") || get("sublocality") || get("administrative_area_level_2") || undefined;
  const state = get("administrative_area_level_1", true);
  const zip = get("postal_code");

  const lat =
    place.location && "lat" in place.location
      ? typeof place.location.lat === "function"
        ? (place.location as google.maps.LatLng).lat()
        : place.location.lat
      : undefined;
  const lng =
    place.location && "lng" in place.location
      ? typeof place.location.lng === "function"
        ? (place.location as google.maps.LatLng).lng()
        : place.location.lng
      : undefined;

  return {
    formatted:
      place.formattedAddress ||
      [street, city, state, zip].filter(Boolean).join(", "),
    placeId: place.id,
    street,
    city,
    state,
    zip,
    lat,
    lng,
  };
}

export function parsePlaceResult(place: google.maps.places.PlaceResult): PropertyAddress {
  const components = place.address_components ?? [];
  const get = (type: string, short = false) => {
    const part = components.find((c) => c.types.includes(type));
    return short ? part?.short_name : part?.long_name;
  };

  const streetNumber = get("street_number");
  const route = get("route");
  const street = [streetNumber, route].filter(Boolean).join(" ").trim() || undefined;
  const city =
    get("locality") || get("sublocality") || get("administrative_area_level_2") || undefined;
  const state = get("administrative_area_level_1", true);
  const zip = get("postal_code");

  return {
    formatted: place.formatted_address || [street, city, state, zip].filter(Boolean).join(", "),
    placeId: place.place_id,
    street,
    city,
    state,
    zip,
    lat: place.geometry?.location?.lat(),
    lng: place.geometry?.location?.lng(),
  };
}
