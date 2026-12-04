package api

import "fmt"

// MaxSocketPathBytes is the longest socket path the service accepts, macOS's limit, on every platform.
const MaxSocketPathBytes = 103

// CheckSocketPath fails if path is too long for a Unix socket.
func CheckSocketPath(path string) error {
	if len(path) > MaxSocketPathBytes {
		return fmt.Errorf("the socket path %s is too long: it is %d bytes, and a Unix socket allows %d", path, len(path), MaxSocketPathBytes)
	}
	return nil
}
