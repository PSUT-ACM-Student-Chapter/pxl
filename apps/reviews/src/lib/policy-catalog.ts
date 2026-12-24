// PXL Reviews Policy Catalog — re-exported from the shared `@pxl/policy` package.
// Decouples admin roles from platform code and controls global/portal features
// while keeping student review submissions strictly anonymous.

export {
  DEFAULT_REVIEWS_ROLES,
  REVIEWS_CAPABILITIES,
  REVIEWS_CAPABILITY_KEYS,
  REVIEWS_FEATURES,
  REVIEWS_FEATURE_KEYS,
  REVIEWS_ROLE_COLOR_CHOICES as ROLE_COLOR_CHOICES,
  isReviewsCapability,
  isReviewsFeatureKey,
  type ReviewsCapability,
  type ReviewsFeatureKey,
} from "@pxl/policy";
