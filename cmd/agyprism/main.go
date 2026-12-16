package main

import (
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"

	agyprism "github.com/GaoGeng12138/AgyPrism"
	"github.com/GaoGeng12138/AgyPrism/internal/bundle"
	"github.com/GaoGeng12138/AgyPrism/internal/installer"
	"github.com/GaoGeng12138/AgyPrism/internal/shared"
)

type cliArgs []string

func parseBoolFlagValue(flag, raw string) (bool, error) {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case "true", "1", "yes":
		return true, nil
	case "false", "0", "no":
		return false, nil
	default:
		return false, fmt.Errorf("invalid boolean value %q for %s (expected true/false, 1/0, or yes/no)", raw, flag)
	}
}

func (a cliArgs) boolFlag(flag string) (bool, error) {
	val := false
	for _, x := range a {
		if x == "--" {
			break
		}
		if x == flag {
			val = true
			continue
		}
		if strings.HasPrefix(x, flag+"=") {
			b, err := parseBoolFlagValue(flag, x[len(flag)+1:])
			if err != nil {
				return false, err
			}
			val = b
		}
	}
	return val, nil
}

func (a cliArgs) mustBoolFlag(flag string) bool {
	v, err := a.boolFlag(flag)
	if err != nil {
		fatalf("[ERROR] %v", err)
	}
	return v
}

func (a cliArgs) has(flag string) bool {
	v, err := a.boolFlag(flag)
	return err == nil && v
}

func (a cliArgs) dirFlag(flag string) (val string, present bool, err error) {
	for i := 0; i < len(a); i++ {
		x := a[i]
		if x == "--" {
			break
		}
		if x == flag {
			present = true
			if i+1 >= len(a) {
				return "", true, fmt.Errorf("%s requires a directory path", flag)
			}
			next := a[i+1]
			trimmed := strings.TrimSpace(next)
			if trimmed == "" {
				return "", true, fmt.Errorf("%s requires a non-empty directory path", flag)
			}
			if strings.HasPrefix(trimmed, "-") {
				return "", true, fmt.Errorf("%s requires a directory path (got flag %q)", flag, next)
			}
			val = trimmed
			i++
			continue
		}
		if strings.HasPrefix(x, flag+"=") {
			present = true
			trimmed := strings.TrimSpace(x[len(flag)+1:])
			if trimmed == "" {
				return "", true, fmt.Errorf("%s requires a non-empty directory path", flag)
			}
			val = trimmed
		}
	}
	return val, present, nil
}

func (a cliArgs) get(flag, fallback string) string {
	for i := 0; i < len(a); i++ {
		x := a[i]
		if x == "--" {
			break
		}
		if x == flag {
			if i+1 < len(a) && !strings.HasPrefix(a[i+1], "-") {
				return a[i+1]
			}
			return fallback
		}
		if strings.HasPrefix(x, flag+"=") {
			return x[len(flag)+1:]
		}
	}
	return fallback
}

const usage = `AgyPrism CLI Usage (agyprism %s):
  agyprism install    [--channel auto|stable|insiders] [--preset light|dark] [--only theme,i18n,metrics,fixes] [--without <list>] [--patch-shortcuts] [--auto-relaunch] [--with-launcher] [--legacy-argv] [--sync-user] [--target-dir <dir>] [--plugins-dir <dir>]
  agyprism activate   [--channel auto|stable|insiders] [--target-dir <dir>]
  agyprism doctor     [--channel auto|stable|insiders] [--target-dir <dir>] [--plugins-dir <dir>]
  agyprism verify     [--safe-mode] [--channel auto|stable|insiders] [--target-dir <dir>]
  agyprism update     [--check] [--target-dir <dir>] [--plugins-dir <dir>]
  agyprism rollback   [--target-dir <dir>] [--plugins-dir <dir>]
  agyprism uninstall  [--purge] [--target-dir <dir>] [--plugins-dir <dir>]
  agyprism sidecar    [--root <dir>] [--core-dir <dir>]   (run by Antigravity from the plugin's sidecar.json)
  agyprism mcp        [--root <dir>] [--core-dir <dir>]   (run by Antigravity from the plugin's mcp_config.json)
  agyprism daemon     [--once] [--disable] [--safe-mode] [--channel auto|stable|insiders] [--port-file <file>] [--root <dir>] [--core-dir <dir>]
  agyprism version
`

func resolveSubcommand(args cliArgs) (string, cliArgs) {
	if len(args) == 0 {
		return "help", nil
	}
	if args[0] == "--version" || args[0] == "-v" {
		return "version", args[1:]
	}
	if !strings.HasPrefix(args[0], "-") {
		return args[0], args[1:]
	}
	return "help", args
}

func validateGlobalDirFlags(args cliArgs) (pluginsDir string, hasPluginsDir bool, err error) {
	pluginsDir, hasPluginsDir, err = args.dirFlag("--plugins-dir")
	if err != nil {
		return "", false, err
	}
	if _, _, err := args.dirFlag("--root"); err != nil {
		return "", false, err
	}
	return pluginsDir, hasPluginsDir, nil
}

func main() {
	args := cliArgs(os.Args[1:])
	if d, present, err := validateGlobalDirFlags(args); err != nil {
		fatalf("[ERROR] %v", err)
	} else if present {
		abs, err := filepath.Abs(d)
		if err != nil {
			fatalf("[ERROR] invalid --plugins-dir %q: %v", d, err)
		}
		_ = os.Setenv("AGYPRISM_PLUGINS_DIR", abs)
	}
	sub, args := resolveSubcommand(args)
	switch sub {
	case "daemon":
		runDaemon(args)
	case "sidecar":
		runSidecar(args)
	case "relaunch-host":
		runRelaunchHost(args)
	case "mcp":
		runMCP(args)
	case "stage-plugin":
		runStagePlugin(args)
	case "bundle":
		runBundle(args)
	case "install":
		runInstall(args)
	case "activate":
		runActivate(args)
	case "doctor":
		runDoctor(args)
	case "verify":
		runVerify(args)
	case "update":
		runUpdate(args)
	case "rollback":
		runRollback(args)
	case "uninstall":
		runUninstall(args)
	case "version", "--version", "-v":
		fmt.Println(agyprism.Version)
	default:
		fmt.Printf(usage, agyprism.Version)
	}
}

func printJSON(w io.Writer, v any) {
	w.Write(shared.MarshalPretty(v, "  "))
}

func ordered(kv ...any) *shared.OrderedMap {
	om := shared.NewOrderedMap()
	for i := 0; i+1 < len(kv); i += 2 {
		om.Set(kv[i].(string), kv[i+1])
	}
	return om
}

func fatalf(format string, a ...any) {
	fmt.Fprintf(os.Stderr, format+"\n", a...)
	os.Exit(1)
}

func selfPath() string {
	p := shared.SelfExecutable()
	if r, err := filepath.EvalSymlinks(p); err == nil {
		return r
	}
	return p
}

func resolveRoot(flag string) string {
	trimmed := strings.TrimSpace(flag)
	if trimmed != "" && !strings.Contains(trimmed, "${") {
		abs, _ := filepath.Abs(trimmed)
		// Manifests written by pre-plugin_data versions pin --root to the legacy dir and in-app updates
		// carry it forward; canonicalize so those installs migrate instead of staying on the legacy layout.
		if legacy := installer.LegacyTargetDir(); legacy != "" && installer.PathsEqual(abs, legacy) {
			if def := installer.DefaultTargetDir(); def != "" && !installer.PathsEqual(def, legacy) {
				_, _ = installer.MigrateLegacyDataDir(def)
				if shared.FileExists(filepath.Join(def, "user", "config.json")) || !shared.FileExists(filepath.Join(legacy, "user", "config.json")) {
					return def
				}
			}
		}
		return abs
	}
	exeDir := filepath.Dir(selfPath())
	if filepath.Base(exeDir) == "bin" && shared.FileExists(filepath.Join(filepath.Dir(exeDir), "user")) {
		return filepath.Dir(exeDir)
	}
	if def := installer.DefaultTargetDir(); def != "" {
		if shared.FileExists(filepath.Join(def, "user")) || !shared.FileExists(filepath.Join(installer.LegacyTargetDir(), "user")) {
			return def
		}
		if legacy := installer.LegacyTargetDir(); legacy != "" && shared.FileExists(filepath.Join(legacy, "user")) {
			_, _ = installer.MigrateLegacyDataDir(def)
			return def
		}
	}
	cwd, _ := os.Getwd()
	return cwd
}

func resolveSource(coreDir string) bundle.Source {
	if coreDir != "" {
		abs, _ := filepath.Abs(coreDir)
		return bundle.DirSource(abs)
	}
	return bundle.EmbeddedSource()
}

func resolveTargetDirArg(args cliArgs) (dir string, explicit bool, err error) {
	d, present, err := args.dirFlag("--target-dir")
	if err != nil {
		return "", true, err
	}
	if !present {
		d = installer.DefaultTargetDir()
		if strings.TrimSpace(d) == "" {
			return "", false, fmt.Errorf("cannot determine default target directory")
		}
	}
	abs, err := filepath.Abs(d)
	if err != nil {
		return "", present, fmt.Errorf("invalid --target-dir %q: %w", d, err)
	}
	return abs, present, nil
}

func targetDirArg(args cliArgs) string {
	dir, _, err := resolveTargetDirArg(args)
	if err != nil {
		fatalf("[ERROR] %v", err)
	}
	return dir
}

func daemonCli(args cliArgs) bundle.CliOpts {
	return bundle.CliOpts{
		SafeMode: args.mustBoolFlag("--safe-mode"),
		RunOnce:  args.mustBoolFlag("--once"),
		Disable:  args.mustBoolFlag("--disable"),
		Channel:  args.get("--channel", ""),
		PortFile: args.get("--port-file", ""),
	}
}
