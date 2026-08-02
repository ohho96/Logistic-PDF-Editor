package protocol

const (
	SyncUpdate byte = 0
	Awareness  byte = 1
)

type DecodedMessage struct {
	Type    byte
	Payload []byte
}

func EncodeMessage(msgType byte, payload []byte) []byte {
	out := make([]byte, len(payload)+1)
	out[0] = msgType
	copy(out[1:], payload)
	return out
}

func DecodeMessage(data []byte) (*DecodedMessage, bool) {
	if len(data) < 1 {
		return nil, false
	}
	t := data[0]
	if t != SyncUpdate && t != Awareness {
		return nil, false
	}
	payload := make([]byte, len(data)-1)
	copy(payload, data[1:])
	return &DecodedMessage{Type: t, Payload: payload}, true
}

func IsAwareness(data []byte) bool {
	return len(data) > 0 && data[0] == Awareness
}
