//go:build !windows && !darwin && !linux

package daemon

func startConfigWatcher(_ []watchDirSpec, _ func(), _ ...string) (func(), bool) {
	return func() {}, false
}
