export type LeadSource = "angi" | "lsa" | "inbound" | "referral" | "other";
export type ServiceScope = "exterior" | "interior" | "interior_exterior";
export type QuoteSource = "pricebook" | "ml" | "manual" | "office_desk";

export interface PropertyAddress {
  formatted: string;
  placeId?: string;
  street?: string;
  city?: string;
  state?: string;
  zip?: string;
  lat?: number;
  lng?: number;
}

export interface PropertyInput {
  address?: PropertyAddress;
  sqft: number;
  stories: number;
  bedrooms?: number;
  bathrooms?: number;
  propertyType?: string;
}

export type FieldSource = "api" | "cache" | "fallback";

export interface FeatureCompleteness {
  hasSqft: boolean;
  hasBeds: boolean;
  hasBaths: boolean;
  hasStories: boolean;
  imputedFields: string[];
  confidencePenalty: number;
}

export interface PropertyLookupResult {
  found: boolean;
  residential: boolean;
  property?: PropertyInput;
  source: "sandiego_gis" | "rentcast" | "cache" | "none";
  fieldSources?: Partial<Record<"sqft" | "bedrooms" | "bathrooms" | "stories" | "propertyType", FieldSource>>;
  completeness?: FeatureCompleteness;
  assessorPropertyType?: string;
  suggestedPropertyKind?: "house" | "townhome" | "condo" | "apartment";
  message?: string;
  warnings?: string[];
}

export interface PaneCounts {
  small: number;
  medium: number;
  large: number;
  skylight: number;
}

export interface WindowEstimateBreakdown {
  method: "inferred";
  propertyKind: "house" | "townhome" | "condo" | "apartment";
  sqft: number;
  stories: number;
  totalSurfaces: number;
  panes: PaneCounts;
  paneMixSource: string;
  priceFromPanes: number;
  priceFromSurfaces: number;
  benchmarkScaledPrice: number;
  blendWeights: { lineItem: number; surface: number; benchmark: number };
  explanation: string[];
}

export interface StaffingAssessment {
  ladderRequired: boolean;
  ladderNotes: string[];
  recommendedCrew: 1 | 2;
  crewReasons: string[];
  laborMultiplier: number;
}

export interface AddonServices {
  quantities: Record<string, number>;
}

export interface EstimateRequest {
  property: PropertyInput;
  scope: ServiceScope;
  leadSource: LeadSource;
  panes: PaneCounts;
  addons?: AddonServices;
  customerName?: string;
  customerPhone?: string;
}

export interface LineItem {
  uuid: string;
  label: string;
  quantity: number;
  unitPrice: number;
  total: number;
  unit: string;
}

export interface PricebookEstimate {
  panes: PaneCounts;
  standardSurfaces: { low: number; mid: number; high: number };
  lineItems: LineItem[];
  alaCarteTotal: number;
  recommendedBundle: "50" | "100" | "custom" | null;
  bundleTotal: number | null;
  bundleItem: LineItem | null;
  suggestedQuote: number;
  warnings: string[];
  notes: string[];
  hcpHandoff: string;
}

export interface MLEstimate {
  available: boolean;
  message: string;
  predictedTotal?: number;
  p25?: number;
  p75?: number;
}

export interface ModelFeatures {
  sqft: number;
  bedrooms: number;
  bathrooms: number;
  stories: number;
  propertyType: string;
  leadSource: LeadSource;
  scope: ServiceScope;
  missingCount: number;
  confidencePenalty: number;
  homeKind?: "house" | "townhome" | "condo" | "apartment";
  propertyKind?: "house" | "townhome" | "condo" | "apartment";
  /** User typed sqft/beds/baths on the call */
  userProvidedSqft?: boolean;
  parcelMatched?: boolean;
}

export interface ConfidenceBand {
  low: number;
  mid: number;
  high: number;
}

export interface PricePredictionResult {
  recommended: number;
  band: ConfidenceBand;
  guardrailFloor: number;
  guardrailCeiling: number;
  adjustedByGuardrail: boolean;
  modelVersion: string;
  /** Exterior base before Both/Interior derivation */
  exteriorBase?: number;
  interiorExteriorMultiplier?: number;
}

/** Phone/desk quote trio — Exterior is primary; Both/Interior derived from it. */
export interface ScopePriceTable {
  exterior: number;
  both: number;
  interior: number;
}

export interface CostEstimateBreakdown {
  exteriorRegression: number;
  formula: string[];
}

export interface DurationPredictionResult {
  hours: number;
  band: ConfidenceBand;
  staffingPlan: {
    oneTechHours: number;
    twoTechHours: number;
    recommendedCrew: 1 | 2;
    ladderRequired: boolean;
    ladderNotes: string[];
    crewReasons: string[];
  };
  modelVersion: string;
}

export interface EstimatePredictionResult {
  property: PropertyInput;
  features: ModelFeatures;
  confidenceScore: number;
  warnings: string[];
  price: PricePredictionResult;
  /** Always-present Exterior / Both / Interior (derived from Exterior). */
  scopePrices: ScopePriceTable;
  cost: CostEstimateBreakdown;
  /** @deprecated internal debug only */
  windows?: WindowEstimateBreakdown;
  /** @deprecated internal debug only */
  staffing?: StaffingAssessment;
  /** @deprecated internal debug only */
  duration?: DurationPredictionResult;
}

export interface SavedEstimate {
  id: string;
  createdAt: string;
  quoteSource: QuoteSource;
  total: number;
  leadSource: LeadSource;
  customerName?: string;
  customerPhone?: string;
  address?: string;
  predictedHours?: number;
  confidenceScore?: number;
  modelVersion?: string;
  scope?: ServiceScope;
  sqft?: number;
  bedrooms?: number;
  bathrooms?: number;
  stories?: number;
  /** Price actually charged / agreed on the job */
  actualFinalPrice?: number;
  actualHours?: number;
  correctedAt?: string;
  correctionNotes?: string;
  /** When the pricing model was last rebuilt from this correction */
  modelAppliedAt?: string;
  correctionErrorPct?: number;
  payload: unknown;
}

export interface CorrectionLogRow {
  id: string;
  estimateId?: string;
  correctedAt: string;
  address: string;
  scope: ServiceScope;
  leadSource: LeadSource;
  sqft: number;
  bedrooms: number;
  bathrooms: number;
  stories: number;
  predictedPrice: number;
  actualFinalPrice: number;
  modelVersion?: string;
  notes?: string;
}
