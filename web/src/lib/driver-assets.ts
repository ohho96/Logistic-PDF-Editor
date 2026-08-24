import type { DriverAsset, DriverProfile } from "@logistic-pdf/shared-types";

export function getDriverAssets(profile?: DriverProfile): DriverAsset[] {
  return profile?.assets ?? [];
}

export function getDriverInitialsAssets(profile?: DriverProfile): DriverAsset[] {
  return getDriverAssets(profile).filter((asset) => asset.kind === "initials");
}

export function getDriverSignatureAssets(profile?: DriverProfile): DriverAsset[] {
  return getDriverAssets(profile).filter((asset) => asset.kind === "signature");
}

export function getPrimarySignatureUrl(profile?: DriverProfile): string | undefined {
  const signatures = getDriverSignatureAssets(profile);
  if (signatures.length > 0) {
    return signatures[0]?.signatureUrl ?? profile?.signatureUrl;
  }
  return profile?.signatureUrl;
}
