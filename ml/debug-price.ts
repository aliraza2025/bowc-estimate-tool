import { regressionExteriorPrice } from "../src/lib/cost-estimator";
import { lookupScopedPrice } from "../src/lib/lookup-pricing";
import { predictEstimate } from "../src/lib/predictor";

const features = {
  sqft: 2200,
  bedrooms: 4,
  bathrooms: 3,
  stories: 2,
  propertyType: "house",
  leadSource: "inbound" as const,
  scope: "exterior" as const,
  missingCount: 0,
  confidencePenalty: 0,
  propertyKind: "house" as const,
  userProvidedSqft: true,
  parcelMatched: false,
};

const reg = regressionExteriorPrice(features) * 1.12;
const lookup = lookupScopedPrice(features, "exterior", "house", reg);
const final = predictEstimate({
  property: { sqft: 2200, stories: 2, bedrooms: 4, bathrooms: 3 },
  leadSource: "inbound",
  scope: "exterior",
  userProvidedSqft: true,
});

console.log({ reg, lookup, final: final.price.recommended, weight: lookup.lookupWeight });
