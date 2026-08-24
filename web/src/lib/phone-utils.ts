function extractDigits(input: string): string {
  return input.replace(/\D/g, "");
}

function isUsAreaCodeStart(digit: string): boolean {
  return digit >= "2" && digit <= "9";
}

export function normalizePhoneNumber(input: string): string {
  const digits = extractDigits(input.trim());

  if (digits.length === 0) {
    throw new Error("Enter a valid 10-digit US phone number");
  }

  if (digits.length === 10 && isUsAreaCodeStart(digits[0]!)) {
    return `+1${digits}`;
  }

  if (digits.length === 11 && digits.startsWith("1") && isUsAreaCodeStart(digits[1]!)) {
    return `+${digits}`;
  }

  if (digits.length > 11 && digits.startsWith("1") && isUsAreaCodeStart(digits[1]!)) {
    return `+${digits.slice(0, 11)}`;
  }

  if (digits.length === 11 && isUsAreaCodeStart(digits[0]!)) {
    return `+1${digits.slice(0, 10)}`;
  }

  if (digits.length > 10) {
    const local = digits.slice(-10);
    if (isUsAreaCodeStart(local[0]!)) {
      return `+1${local}`;
    }
  }

  if (input.trim().startsWith("+") && digits.length >= 10 && digits.length <= 15) {
    return `+${digits}`;
  }

  throw new Error("Enter a valid 10-digit US phone number");
}
