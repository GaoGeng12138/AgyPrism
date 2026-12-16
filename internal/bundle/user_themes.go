package bundle

import (
	"crypto/sha256"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"sort"
	"strings"
)

// All child lookups stay relative to the directory handle, including the
// signature scan. A symlink inside a pack cannot resolve outside that pack.
func openThemeRoot(dir string) (*os.Root, []fs.DirEntry, error) {
	fi, err := os.Lstat(dir)
	if err != nil {
		return nil, nil, err
	}
	if fi.Mode()&os.ModeSymlink != 0 {
		return nil, nil, fmt.Errorf("symlink theme root is not allowed")
	}
	root, err := os.OpenRoot(dir)
	if err != nil {
		return nil, nil, err
	}
	current, err := root.Stat(".")
	if err == nil && !os.SameFile(fi, current) {
		err = errors.New("theme root changed while opening")
	}
	var entries []fs.DirEntry
	if err == nil {
		entries, err = fs.ReadDir(root.FS(), ".")
	}
	if err != nil {
		root.Close()
		return nil, nil, err
	}
	return root, entries, nil
}

func readThemeFile(root *os.Root, name string) (string, error) {
	fi, err := root.Lstat(name)
	if errors.Is(err, fs.ErrNotExist) {
		return "", nil
	}
	if err != nil {
		return "", err
	}
	if fi.Mode()&os.ModeSymlink != 0 {
		return "", fmt.Errorf("symlink file %q is not allowed", name)
	}
	if !fi.Mode().IsRegular() {
		return "", fmt.Errorf("%q is not a regular file", name)
	}
	const limit = 2 * 1024 * 1024
	if fi.Size() > limit {
		return "", fmt.Errorf("file %q exceeds %d bytes limit", name, limit)
	}
	file, err := root.Open(name)
	if err != nil {
		return "", err
	}
	defer file.Close()
	actual, err := file.Stat()
	if err != nil {
		return "", err
	}
	if !actual.Mode().IsRegular() || !os.SameFile(fi, actual) {
		return "", fmt.Errorf("file %q changed while opening", name)
	}
	b, err := io.ReadAll(io.LimitReader(file, limit+1))
	if err != nil {
		return "", err
	}
	if len(b) > limit {
		return "", fmt.Errorf("file %q exceeds %d bytes limit", name, limit)
	}
	return string(b), nil
}

func readUserThemePackDir(root *os.Root, dirID string, disableJS bool, previous ThemePack) (*ThemePack, error) {
	// Compile exactly the bytes we fingerprint. Avoid parsing every unchanged
	// palette and JS program each time a different theme or preference changes.
	files := make(map[string]string, len(themePackFiles))
	h := sha256.New()
	fmt.Fprintf(h, "js:%t;", !disableJS)
	for _, name := range themePackFiles {
		if disableJS && name == "hook.js" {
			continue
		}
		raw, err := readThemeFile(root, name)
		if err != nil {
			return nil, fmt.Errorf("read %s: %w", name, err)
		}
		files[name] = raw
		fmt.Fprintf(h, "%d:", len(raw))
		h.Write([]byte(raw))
	}
	var hash [32]byte
	copy(hash[:], h.Sum(nil))
	if previous.inputHash == hash {
		return &previous, nil
	}
	pack, err := compilePack(dirID, "user", disableJS, func(name string) (string, error) { return files[name], nil })
	if err != nil {
		return nil, err
	}
	pack.inputHash = hash
	return pack, nil
}

func withoutHook(p ThemePack) ThemePack {
	if p.HookJS != "" {
		p.inputHash = [32]byte{}
		p.HookJS = ""
		p.Manifest.HookRevision = ""
		p.Manifest.HasScene = false
		if p.Palette != nil {
			populateManifestDerived(&p.Manifest, p.Palette, p.IconsCSS, "", p.Manifest.Source)
		} else {
			p.Manifest.HasBackdrop = false
			p.Manifest.Backdrop = nil
		}
		p.setRevision()
	}
	return p
}

func (s Source) readUserThemes(publish bool) ([]ThemePack, []ThemeLoadError) {
	dir := strings.TrimSpace(s.UserThemesDir)
	var prev map[string]ThemePack
	session := s.session
	if session != nil {
		session.mu.Lock()
		defer session.mu.Unlock()
		if session.dir == dir {
			prev = session.good
		}
	}
	next := make(map[string]ThemePack)
	var issues []ThemeLoadError
	root, entries, err := openThemeRoot(dir)
	if err != nil {
		// Only a confirmed deletion drops the catalog. Transient directory
		// errors still respect a newly revoked customJs permission.
		if !errors.Is(err, fs.ErrNotExist) {
			issues = append(issues, ThemeLoadError{Source: "user", Error: fmt.Sprintf("read themes directory: %v", err)})
			for id, p := range prev {
				if s.DisableUserJS {
					p = withoutHook(p)
				}
				next[id] = p
			}
		}
	} else {
		defer root.Close()
		for _, entry := range entries {
			id := entry.Name()
			if ignoredThemeEntry(id) {
				continue
			}
			if entry.Type()&os.ModeSymlink != 0 {
				issues = append(issues, ThemeLoadError{ID: id, Source: "user", Error: "symlink theme folders are not allowed"})
				continue
			}
			if !entry.IsDir() {
				continue
			}
			if !isValidThemeID(id) {
				issues = append(issues, ThemeLoadError{ID: id, Source: "user", Error: fmt.Sprintf("invalid theme folder name %q (allowed: letters, digits, -, _)", id)})
				continue
			}
			old, ok := prev[id]
			pack, err := s.loadUserPack(root, id, old, ok)
			if err != nil {
				issues = append(issues, ThemeLoadError{ID: id, Source: "user", Error: err.Error()})
			}
			if pack != nil {
				next[id] = *pack
			}
		}
	}
	if publish && session != nil {
		session.dir, session.good = dir, next
	}
	packs := make([]ThemePack, 0, len(next))
	for _, p := range next {
		packs = append(packs, p)
	}
	sort.Slice(packs, func(i, j int) bool { return packs[i].Manifest.ID < packs[j].Manifest.ID })
	return packs, issues
}

func (s Source) loadUserPack(parent *os.Root, id string, old ThemePack, hasOld bool) (*ThemePack, error) {
	fi, err := parent.Lstat(id)
	if err == nil && (!fi.IsDir() || fi.Mode()&os.ModeSymlink != 0) {
		return nil, fmt.Errorf("theme directory replaced by a symlink or file")
	}
	var root *os.Root
	if err == nil {
		root, err = parent.OpenRoot(id)
	}
	if err == nil {
		defer root.Close()
		actual, statErr := root.Stat(".")
		if statErr != nil || !os.SameFile(fi, actual) {
			return nil, errors.New("theme directory changed while opening")
		}
		pack, loadErr := readUserThemePackDir(root, id, s.DisableUserJS, old)
		if loadErr == nil || errors.Is(loadErr, errUnsupportedPalette) {
			return pack, loadErr
		}
		err = loadErr
		hook, hookErr := root.Lstat("hook.js")
		if errors.Is(hookErr, fs.ErrNotExist) || (hookErr == nil && !hook.Mode().IsRegular()) {
			old = withoutHook(old)
		}
	} else if errors.Is(err, fs.ErrNotExist) {
		return nil, err
	}
	if !hasOld {
		return nil, err
	}
	if s.DisableUserJS {
		old = withoutHook(old)
	}
	return &old, err
}
