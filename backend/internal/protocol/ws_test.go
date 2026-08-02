package protocol

import "testing"

func TestEncodeDecodeRoundTrip(t *testing.T) {
	payload := []byte{1, 2, 3, 4}
	encoded := EncodeMessage(SyncUpdate, payload)
	decoded, ok := DecodeMessage(encoded)
	if !ok {
		t.Fatal("decode failed")
	}
	if decoded.Type != SyncUpdate {
		t.Fatalf("type = %d", decoded.Type)
	}
	if string(decoded.Payload) != string(payload) {
		t.Fatalf("payload mismatch")
	}
}

func TestDecodeRejectsInvalidType(t *testing.T) {
	_, ok := DecodeMessage([]byte{9, 1})
	if ok {
		t.Fatal("expected reject")
	}
}
