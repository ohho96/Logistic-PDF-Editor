package phone

import (
	"errors"
	"fmt"
	"math/rand"
	"strings"
)

func NormalizePhoneNumber(input string) (string, error) {
	digits := strings.Map(func(r rune) rune {
		if r >= '0' && r <= '9' {
			return r
		}
		return -1
	}, input)

	if len(digits) == 10 {
		return "+1" + digits, nil
	}
	if len(digits) == 11 && strings.HasPrefix(digits, "1") {
		return "+" + digits, nil
	}
	if strings.HasPrefix(input, "+") && len(digits) >= 10 {
		return "+" + digits, nil
	}
	return "", errors.New("invalid phone number format")
}

func MaskPhoneNumber(phoneNumber string) string {
	if len(phoneNumber) < 4 {
		return "****"
	}
	prefix := phoneNumber[:len(phoneNumber)-4]
	masked := strings.Map(func(r rune) rune {
		if r >= '0' && r <= '9' {
			return '*'
		}
		return r
	}, prefix)
	return masked + phoneNumber[len(phoneNumber)-4:]
}

func GenerateOTPCode() string {
	return fmt.Sprintf("%06d", rand.Intn(900000)+100000)
}
