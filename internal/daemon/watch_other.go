//go:build !windows && !darwin && !linux

package daemon

func startConfigWatcher(_ []string, _ func(), _ ...string) (func(), bool) {
	return func() {}, false
}
