//! Driver name and phone helpers (ported from driver-name.ts and phone-utils.ts).

pub struct NameParts {
    pub first_name: String,
    pub last_name: String,
    pub name: String,
}

pub fn split_driver_name(name: &str) -> (String, String) {
    let trimmed = name.trim();
    if trimmed.is_empty() {
        return (String::new(), String::new());
    }
    match trimmed.find(' ') {
        None => (trimmed.to_string(), String::new()),
        Some(index) => (trimmed[..index].to_string(), trimmed[index + 1..].trim().to_string()),
    }
}

pub fn join_driver_name(first: &str, last: &str, fallback: &str) -> String {
    let joined = format!("{first} {last}").trim().to_string();
    if joined.is_empty() { fallback.to_string() } else { joined }
}

pub fn driver_name_parts(name: &str, first: Option<&str>, last: Option<&str>) -> NameParts {
    let first = first.unwrap_or("").trim().to_string();
    let last = last.unwrap_or("").trim().to_string();
    if !first.is_empty() || !last.is_empty() {
        let full = join_driver_name(&first, &last, name);
        return NameParts { first_name: first, last_name: last, name: full };
    }
    let (first, last) = split_driver_name(name);
    let full = join_driver_name(&first, &last, name);
    NameParts { first_name: first, last_name: last, name: full }
}

fn first_word(value: &str) -> String {
    value.split_whitespace().next().unwrap_or("").to_string()
}

/// First first-name and first last-name, used for signatures and initials.
pub fn sign_name_parts(name: &str, first: Option<&str>, last: Option<&str>) -> NameParts {
    let stored_first = first.unwrap_or("").trim();
    let stored_last = last.unwrap_or("").trim();
    if !stored_first.is_empty() || !stored_last.is_empty() {
        let first = first_word(stored_first);
        let last = first_word(stored_last);
        let full = join_driver_name(&first, &last, "");
        return NameParts { first_name: first, last_name: last, name: full };
    }
    let tokens: Vec<&str> = name.split_whitespace().collect();
    let first = tokens.first().copied().unwrap_or("").to_string();
    let last = if tokens.len() > 1 { tokens[tokens.len() - 1].to_string() } else { String::new() };
    let full = join_driver_name(&first, &last, &first);
    NameParts { first_name: first, last_name: last, name: full }
}

pub fn sign_initials(name: &str, first: Option<&str>, last: Option<&str>) -> String {
    let parts = sign_name_parts(name, first, last);
    let mut out = String::new();
    if let Some(ch) = parts.first_name.chars().next() {
        out.push(ch);
    }
    if let Some(ch) = parts.last_name.chars().next() {
        out.push(ch);
    }
    out.to_uppercase()
}

fn area_code_start(ch: u8) -> bool {
    (b'2'..=b'9').contains(&ch)
}

/// Normalizes a US phone number to `+1XXXXXXXXXX` (same rules as the web app).
pub fn normalize_phone_number(input: &str) -> Result<String, String> {
    const ERROR: &str = "Enter a valid 10-digit US phone number";
    let digits: String = input.trim().chars().filter(char::is_ascii_digit).collect();
    let bytes = digits.as_bytes();
    let len = bytes.len();
    if len == 0 {
        return Err(ERROR.into());
    }
    if len == 10 && area_code_start(bytes[0]) {
        return Ok(format!("+1{digits}"));
    }
    if len == 11 && bytes[0] == b'1' && area_code_start(bytes[1]) {
        return Ok(format!("+{digits}"));
    }
    if len > 11 && bytes[0] == b'1' && area_code_start(bytes[1]) {
        return Ok(format!("+{}", &digits[..11]));
    }
    if len == 11 && area_code_start(bytes[0]) {
        return Ok(format!("+1{}", &digits[..10]));
    }
    if len > 10 {
        let local = &digits[len - 10..];
        if area_code_start(local.as_bytes()[0]) {
            return Ok(format!("+1{local}"));
        }
    }
    if input.trim().starts_with('+') && (10..=15).contains(&len) {
        return Ok(format!("+{digits}"));
    }
    Err(ERROR.into())
}

fn last_ten_digits(value: &str) -> String {
    let digits: Vec<char> = value.chars().filter(char::is_ascii_digit).collect();
    let start = digits.len().saturating_sub(10);
    digits[start..].iter().collect()
}

pub fn phones_look_equal(left: &str, right: &str) -> bool {
    let a = last_ten_digits(left);
    let b = last_ten_digits(right);
    a.len() == 10 && a == b
}

pub fn driver_numbers_look_equal(left: &str, right: &str) -> bool {
    let a = left.trim().to_lowercase();
    let b = right.trim().to_lowercase();
    if a.is_empty() || b.is_empty() {
        return false;
    }
    if a == b {
        return true;
    }
    let digits_a: String = a.chars().filter(char::is_ascii_digit).collect();
    let digits_b: String = b.chars().filter(char::is_ascii_digit).collect();
    !digits_a.is_empty() && digits_a == digits_b
}

/// Pretty `(555) 555-0100` for display; leaves anything else alone.
pub fn format_phone(phone: &str) -> String {
    let digits = last_ten_digits(phone);
    if digits.len() != 10 {
        return phone.to_string();
    }
    format!("({}) {}-{}", &digits[..3], &digits[3..6], &digits[6..])
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_split_and_sign() {
        assert_eq!(split_driver_name("Maria Elena Garcia Lopez"), ("Maria".into(), "Elena Garcia Lopez".into()));
        let parts = sign_name_parts("ignored", Some("Maria Elena"), Some("Garcia Lopez"));
        assert_eq!(parts.name, "Maria Garcia");
        assert_eq!(sign_initials("Ann Driver", None, None), "AD");
        assert_eq!(sign_initials("Cher", None, None), "C");
        let parts = sign_name_parts("Maria Elena Garcia Lopez", None, None);
        assert_eq!(parts.name, "Maria Lopez");
    }

    #[test]
    fn phone_normalization() {
        assert_eq!(normalize_phone_number("(555) 555-0100").unwrap(), "+15555550100");
        assert_eq!(normalize_phone_number("1-555-555-0100").unwrap(), "+15555550100");
        assert_eq!(normalize_phone_number("15555550100 ext 9").unwrap(), "+15555550100");
        assert!(normalize_phone_number("123").is_err());
        assert!(normalize_phone_number("").is_err());
        assert!(phones_look_equal("+1 (555) 555-0100", "5555550100"));
        assert!(!phones_look_equal("", ""));
        assert_eq!(format_phone("+15555550100"), "(555) 555-0100");
    }

    #[test]
    fn driver_number_equality() {
        assert!(driver_numbers_look_equal("D-044", "44") == false);
        assert!(driver_numbers_look_equal("#44", "44"));
        assert!(driver_numbers_look_equal("abc", "ABC"));
        assert!(!driver_numbers_look_equal("", "44"));
    }
}
