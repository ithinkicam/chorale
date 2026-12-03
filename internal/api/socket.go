package api

import "fmt"

// MaxSocketPathBytes is the longest socket path the service accepts, macOS's limit, on every platform.
const MaxSocketPathBytes = 103

// CheckSocketPath fails if path is too long for a Unix socket.
func CheckSocketPath(path string) error {
	if len(path) > MaxSocketPathBytes {
		return fmt.Errorf("the socket path %s is %d bytes, longer than the %d bytes a Unix socket allows", path, len(path), MaxSocketPathBytes)
	}
	return nil
}
