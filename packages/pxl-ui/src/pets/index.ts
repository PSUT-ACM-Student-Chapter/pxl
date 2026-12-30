// Dedicated server-safe leaf entrypoint for `@pxl/ui/pets` (used ONLY by apps/arena and apps/ide).
// Never re-exported from `@pxl/ui` root so apps/site, apps/reviews, and apps/analytics bundle 0 bytes of pet code.
// Interactive client components like `PetToyOverlay` live on their own leaf export (`@pxl/ui/pets/PetToyOverlay`)
// so Server Components importing sprites never pull client toy physics into RSC manifests.

export * from "./cats";
export * from "./panda";
export * from "./pet-toys";
export * from "./PandaSprite";
export * from "./CatSprite";
