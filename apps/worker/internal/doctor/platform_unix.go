//go:build !windows

package doctor

import "os"

func isEffectiveRoot() bool {
	return os.Geteuid() == 0
}
