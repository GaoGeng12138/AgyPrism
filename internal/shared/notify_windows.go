//go:build windows

package shared

import (
	"context"
	"os"
	"os/exec"
)

// winToastScript 通过环境变量安全读取标题与正文，优先发送原生 WinRT Toast，失败时静默回退。
const winToastScript = `
$ErrorActionPreference = 'SilentlyContinue'
$title = $env:AGYPRISM_NOTIFY_TITLE
$body = $env:AGYPRISM_NOTIFY_BODY
if ([string]::IsNullOrWhiteSpace($title)) { exit 0 }
try {
  [Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null
  [Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime] | Out-Null
  $xml = New-Object Windows.Data.Xml.Dom.XmlDocument
  $xml.LoadXml('<toast><visual><binding template="ToastText02"><text id="1"></text><text id="2"></text></binding></visual></toast>')
  $nodes = $xml.GetElementsByTagName('text')
  $nodes.Item(0).AppendChild($xml.CreateTextNode($title)) | Out-Null
  if (-not [string]::IsNullOrWhiteSpace($body)) {
    $nodes.Item(1).AppendChild($xml.CreateTextNode($body)) | Out-Null
  }
  $toast = [Windows.UI.Notifications.ToastNotification]::new($xml)
  $appId = '{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\WindowsPowerShell\v1.0\powershell.exe'
  [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($appId).Show($toast)
} catch {}
`

func sendPlatformNotification(ctx context.Context, title, body, _ string) error {
	ps, err := exec.LookPath("powershell.exe")
	if err != nil {
		return err
	}
	cmd := exec.CommandContext(ctx, ps, "-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-Command", winToastScript)
	HideWindow(cmd)
	cmd.Env = append(os.Environ(),
		"AGYPRISM_NOTIFY_TITLE="+title,
		"AGYPRISM_NOTIFY_BODY="+body,
	)
	return cmd.Run()
}
