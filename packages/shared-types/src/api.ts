export interface DriverAsset {
  id: string;
  kind: "initials" | "signature";
  label: string;
  value?: string;
  signatureUrl?: string;
  createdAt: string;
  createdBy: string;
}

export interface DriverRecord {
  phoneNumber: string;
  userId: string;
  driverNumber?: string;
  firstName?: string;
  lastName?: string;
  name: string;
  truckNumber?: string;
  truckPlate?: string;
  partnerNumber?: string;
  initials?: string;
  assets?: DriverAsset[];
  createdAt: string;
  createdBy: string;
}

export interface DriverProfile extends DriverRecord {
  signatureUrl?: string;
}

export interface RegisterDriverRequest {
  phoneNumber: string;
  driverNumber: string;
  name?: string;
  firstName: string;
  lastName: string;
  truckNumber?: string;
  truckPlate?: string;
  partnerNumber?: string;
}

export interface UpdateDriverRequest {
  driverNumber?: string;
  firstName?: string;
  lastName?: string;
  truckNumber?: string;
  truckPlate?: string;
  partnerNumber?: string;
  initials?: string;
}

export interface InitialDocument {
  initialDocumentId: string;
  name: string;
  description?: string;
  fileName?: string;
  downloadUrl?: string;
  createdAt: string;
  createdBy: string;
}

export type ScriptSlotKind =
  | "signature"
  | "initials"
  | "name"
  | "firstName"
  | "lastName"
  | "date"
  | "reference"
  | "location"
  | "phone"
  | "driverNumber"
  | "truckNumber"
  | "truckPlate"
  | "partnerNumber"
  | "text"
  | "prefill";

export interface ScriptSlot {
  id: string;
  kind: ScriptSlotKind;
  page: number;
  x: number;
  y: number;
  width: number;
  height: number;
  label?: string;
  /** Internal group id when a field should not share a generate input. */
  ref?: string;
  /**
   * Who fills the box: driver 0–4 (looked up from the Drivers list), "office"
   * (dispatcher / CSR), or "party:<name>" (Shipper, Consignee, a custom name…),
   * typed on Fill. Omitted means office.
   */
  driverIndex?: 0 | 1 | 2 | 3 | 4 | "office" | `party:${string}`;
  /** Value stamped from the script. Hidden from Fill when set. */
  prefill?: string;
  /** Driver box typed on Fill instead of filled from the Drivers list. */
  typeOnFill?: boolean;
}

export interface SigningScript {
  scriptId: string;
  name: string;
  initialDocumentId: string;
  slots?: ScriptSlot[];
  createdAt: string;
  createdBy: string;
}

export interface CreateScriptRequest {
  name: string;
  initialDocumentId: string;
  slots?: ScriptSlot[];
}

export interface FilledCopy {
  fileName: string;
  modifiedAt: string;
}
