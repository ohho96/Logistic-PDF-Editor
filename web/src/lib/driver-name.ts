export function splitDriverName(name: string): { firstName: string; lastName: string } {
  const trimmed = name.trim();
  if (!trimmed) {
    return { firstName: "", lastName: "" };
  }
  const spaceIndex = trimmed.indexOf(" ");
  if (spaceIndex === -1) {
    return { firstName: trimmed, lastName: "" };
  }
  return {
    firstName: trimmed.slice(0, spaceIndex),
    lastName: trimmed.slice(spaceIndex + 1).trim(),
  };
}

export function joinDriverName(
  firstName?: string,
  lastName?: string,
  fallback = "",
): string {
  const fromParts = `${firstName ?? ""} ${lastName ?? ""}`.trim();
  return fromParts || fallback;
}

export function driverNameParts(driver: {
  name: string;
  firstName?: string;
  lastName?: string;
}): { firstName: string; lastName: string; name: string } {
  const firstName = driver.firstName?.trim() ?? "";
  const lastName = driver.lastName?.trim() ?? "";
  if (firstName || lastName) {
    return {
      firstName,
      lastName,
      name: joinDriverName(firstName, lastName, driver.name),
    };
  }
  const split = splitDriverName(driver.name);
  return {
    firstName: split.firstName,
    lastName: split.lastName,
    name: joinDriverName(split.firstName, split.lastName, driver.name),
  };
}

export function firstNameWord(value: string): string {
  return value.trim().split(/\s+/).find(Boolean) ?? "";
}

/** First first name and first last name, for initials and signature on fill. */
export function signNameParts(driver: {
  name: string;
  firstName?: string;
  lastName?: string;
}): { firstName: string; lastName: string; name: string } {
  const storedFirst = driver.firstName?.trim() ?? "";
  const storedLast = driver.lastName?.trim() ?? "";
  if (storedFirst || storedLast) {
    const firstName = firstNameWord(storedFirst);
    const lastName = firstNameWord(storedLast);
    return {
      firstName,
      lastName,
      name: joinDriverName(firstName, lastName),
    };
  }
  const tokens = driver.name.trim().split(/\s+/).filter(Boolean);
  const firstName = tokens[0] ?? "";
  const lastName = tokens.length > 1 ? (tokens[tokens.length - 1] ?? "") : "";
  return {
    firstName,
    lastName,
    name: joinDriverName(firstName, lastName, firstName),
  };
}

export function signInitials(driver: {
  name: string;
  firstName?: string;
  lastName?: string;
}): string {
  const { firstName, lastName } = signNameParts(driver);
  return `${firstName.charAt(0)}${lastName.charAt(0)}`.toUpperCase();
}
