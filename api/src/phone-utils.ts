/**
 * Normalize a phone number to E.164 format.
 * Accepts US numbers with or without country code.
 */
export function normalizePhoneNumber(input: string): string {
  const digits = input.replace(/\D/g, "");

  if (digits.length === 10) {
    return `+1${digits}`;
  }

  if (digits.length === 11 && digits.startsWith("1")) {
    return `+${digits}`;
  }

  if (input.startsWith("+") && digits.length >= 10) {
    return `+${digits}`;
  }

  throw new Error("Invalid phone number format");
}

export function maskPhoneNumber(phoneNumber: string): string {
  if (phoneNumber.length < 4) {
    return "****";
  }
  return `${phoneNumber.slice(0, -4).replace(/\d/g, "*")}${phoneNumber.slice(-4)}`;
}

export function generateOtpCode(): string {
  return String(Math.floor(100000 + Math.random() * 900000));
}
