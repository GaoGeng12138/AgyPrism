package shared

import (
	"bytes"
	"context"
	"errors"
	"os"
	"os/exec"
	"strings"
	"time"
)

// ErrProcessIdentityMismatch is returned when a PID's executable image does not belong to AgyPrism.
var ErrProcessIdentityMismatch = errors.New("process image is not agyprism")

type CmdResult struct {
	Stdout string
	Status int
}

func RunCmd(timeout time.Duration, name string, args ...string) CmdResult {
	if timeout <= 0 {
		timeout = 30 * time.Second
	}
	ctx, cancel := context.WithTimeout(context.Background(), timeout)
	defer cancel()
	cmd := exec.CommandContext(ctx, name, args...)
	HideWindow(cmd)
	var out bytes.Buffer
	cmd.Stdout = &out
	err := cmd.Run()
	status := 0
	if err != nil {
		status = -1
		if ee, ok := err.(*exec.ExitError); ok && ctx.Err() == nil {
			status = ee.ExitCode()
		}
	}
	return CmdResult{Stdout: out.String(), Status: status}
}

func SpawnDetachedHidden(exe string, args ...string) (int, error) {
	cmd := exec.Command(exe, args...)
	detachProcess(cmd)
	HideWindow(cmd)
	if err := cmd.Start(); err != nil {
		return 0, err
	}
	pid := cmd.Process.Pid
	_ = cmd.Process.Release()
	return pid, nil
}

func SelfExecutable() string {
	p, err := os.Executable()
	if err != nil {
		return os.Args[0]
	}
	return p
}

func isAllDigits(s string) bool {
	if s == "" {
		return false
	}
	for i := 0; i < len(s); i++ {
		if s[i] < '0' || s[i] > '9' {
			return false
		}
	}
	return true
}

// isAgyPrismExecutablePath reports whether imagePath refers to an AgyPrism binary
// (including platform-suffixed release binaries and updater-renamed backups of a running binary).
func isAgyPrismExecutablePath(imagePath string) bool {
	s := strings.TrimSpace(imagePath)
	s = strings.TrimSuffix(s, " (deleted)")
	s = strings.TrimSpace(s)
	if s == "" {
		return false
	}
	if idx := strings.LastIndexAny(s, `/\`); idx >= 0 {
		s = s[idx+1:]
	}
	base := strings.ToLower(strings.TrimSpace(s))
	if base == "" {
		return false
	}
	for i := 0; i < 4; i++ {
		trimmed := false
		for _, suffix := range []string{".prev", ".old", ".failed", ".rollback"} {
			if strings.HasSuffix(base, suffix) {
				base = strings.TrimSuffix(base, suffix)
				for {
					dot := strings.LastIndexByte(base, '.')
					if dot <= 0 {
						break
					}
					if !isAllDigits(base[dot+1:]) {
						break
					}
					base = base[:dot]
				}
				trimmed = true
				break
			}
		}
		if !trimmed {
			break
		}
	}
	if base == "agyprism" || base == "agyprism.exe" {
		return true
	}
	if strings.HasPrefix(base, "agyprism-") && !strings.HasSuffix(base, ".test") && !strings.HasSuffix(base, ".test.exe") {
		return true
	}
	return false
}
