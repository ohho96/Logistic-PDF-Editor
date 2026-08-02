package phone

import "testing"

func TestNormalizePhoneNumber(t *testing.T) {
	tests := []struct {
		in   string
		want string
	}{
		{"5555550100", "+15555550100"},
		{"15555550100", "+15555550100"},
		{"+15555550100", "+15555550100"},
	}
	for _, tc := range tests {
		got, err := NormalizePhoneNumber(tc.in)
		if err != nil {
			t.Fatalf("NormalizePhoneNumber(%q): %v", tc.in, err)
		}
		if got != tc.want {
			t.Fatalf("NormalizePhoneNumber(%q) = %q, want %q", tc.in, got, tc.want)
		}
	}
}

func TestMaskPhoneNumber(t *testing.T) {
	got := MaskPhoneNumber("+15555550100")
	if got != "+*******0100" {
		t.Fatalf("mask = %q", got)
	}
}
