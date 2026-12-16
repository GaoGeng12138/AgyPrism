//go:build windows

package shared

import (
	"fmt"
	"runtime"
	"strings"
	"unicode/utf16"
	"unsafe"

	"golang.org/x/sys/windows"
)

const (
	foDelete          = 0x0003
	fofSilent         = 0x0004
	fofNoConfirmation = 0x0010
	fofAllowUndo      = 0x0040
	fofNoErrorUI      = 0x0400
)

var (
	modShell32          = windows.NewLazySystemDLL("shell32.dll")
	procSHFileOperation = modShell32.NewProc("SHFileOperationW")
)

type shFileOpStructW struct {
	hwnd                  uintptr
	wFunc                 uint32
	pFrom                 *uint16
	pTo                   *uint16
	fFlags                uint16
	fAnyOperationsAborted int32
	hNameMappings         uintptr
	lpszProgressTitle     *uint16
}

// moveToTrashOS calls Win32 SHFileOperationW with FO_DELETE + FOF_ALLOWUNDO to move
// absPath to the Windows Recycle Bin without spawning external shell commands.
func moveToTrashOS(absPath string) error {
	cleaned := strings.TrimPrefix(absPath, `\\?\`)
	from := append(utf16.Encode([]rune(cleaned)), 0, 0)
	op := shFileOpStructW{
		wFunc:  foDelete,
		pFrom:  &from[0],
		fFlags: fofAllowUndo | fofNoConfirmation | fofNoErrorUI | fofSilent,
	}
	r1, _, _ := procSHFileOperation.Call(uintptr(unsafe.Pointer(&op)))
	runtime.KeepAlive(from)
	runtime.KeepAlive(op)
	if r1 != 0 {
		return fmt.Errorf("SHFileOperationW move to Recycle Bin failed for %s (code %#x)", absPath, r1)
	}
	if op.fAnyOperationsAborted != 0 {
		return fmt.Errorf("SHFileOperationW move to Recycle Bin aborted for %s", absPath)
	}
	return nil
}
