package metrics

import (
	"bufio"
	"bytes"
	"context"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"strings"
	"time"

	"github.com/GaoGeng12138/AgyPrism/internal/shared"
)

type LSClient struct {
	base  string
	token string
	hc    *http.Client
}

const lsService = "/exa.language_server_pb.LanguageServerService/"

func NewLSClient(addr, token string) *LSClient {
	addr = strings.TrimSpace(addr)
	if addr == "" || token == "" {
		return nil
	}
	if !strings.Contains(addr, "://") {
		addr = "http://" + addr
	}
	u, err := url.Parse(addr)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.User != nil || !shared.IsLoopbackHost(u.Hostname()) {
		return nil
	}
	tr := http.DefaultTransport.(*http.Transport).Clone()
	tr.MaxIdleConns = 32
	tr.MaxIdleConnsPerHost = 16
	tr.IdleConnTimeout = 90 * time.Second
	hc := &http.Client{
		Transport: tr,
		CheckRedirect: func(*http.Request, []*http.Request) error {
			return http.ErrUseLastResponse
		},
	}
	return &LSClient{base: strings.TrimRight(addr, "/"), token: token, hc: hc}
}

// Antigravity injects the local LanguageServerService ConnectRPC address and CSRF token into sidecars.
func NewLSClientFromEnv() *LSClient {
	return NewLSClient(os.Getenv("ANTIGRAVITY_LS_ADDRESS"), os.Getenv("ANTIGRAVITY_CSRF_TOKEN"))
}

type lsError struct {
	Code    string `json:"code"`
	Message string `json:"message"`
}

func (e *lsError) Error() string { return "language server: " + e.Code + ": " + e.Message }

const lsUnaryTimeout = 15 * time.Second

func (c *LSClient) call(ctx context.Context, method string, req, resp any) error {
	if c == nil {
		return errors.New("language server client not configured")
	}
	body, err := json.Marshal(req)
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(ctx, lsUnaryTimeout)
	defer cancel()
	hr, err := http.NewRequestWithContext(ctx, http.MethodPost, c.base+lsService+method, bytes.NewReader(body))
	if err != nil {
		return err
	}
	hr.Header.Set("Content-Type", "application/json")
	hr.Header.Set("Connect-Protocol-Version", "1")
	hr.Header.Set("x-codeium-csrf-token", c.token)
	res, err := c.hc.Do(hr)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		raw, err := io.ReadAll(io.LimitReader(res.Body, 4096))
		if err != nil {
			return err
		}
		e := &lsError{Code: res.Status}
		_ = json.Unmarshal(raw, e)
		return e
	}
	br := bufio.NewReaderSize(io.LimitReader(res.Body, maxEnvelopeBytes), 32*1024)
	if resp != nil {
		if err := json.NewDecoder(br).Decode(resp); err != nil && !errors.Is(err, io.EOF) {
			return err
		}
		// Drain trailing bytes so net/http reuses the keep-alive connection.
		_, _ = io.Copy(io.Discard, io.LimitReader(br, 64))
	} else {
		// Drain unread unary response body so net/http keeps the connection reusable.
		_, _ = io.Copy(io.Discard, io.LimitReader(br, 64<<10))
	}
	return nil
}

// GetPluginEnabled queries LanguageServerService/GetAllPlugins for a plugin's enabled state.
func (c *LSClient) GetPluginEnabled(ctx context.Context, pluginName string) (enabled bool, ok bool) {
	if c == nil || strings.TrimSpace(pluginName) == "" {
		return false, false
	}
	var resp struct {
		Plugins []struct {
			Name      string `json:"name"`
			ID        string `json:"id"`
			Enabled   *bool  `json:"enabled"`
			Disabled  *bool  `json:"disabled"`
			IsEnabled *bool  `json:"isEnabled"`
			Manifest  *struct {
				Name string `json:"name"`
			} `json:"manifest"`
		} `json:"plugins"`
	}
	if err := c.call(ctx, "GetAllPlugins", struct{}{}, &resp); err != nil {
		return false, false
	}
	hasExplicitEnabledSchema := false
	for _, p := range resp.Plugins {
		if p.Enabled != nil || p.IsEnabled != nil {
			hasExplicitEnabledSchema = true
			break
		}
	}
	for _, p := range resp.Plugins {
		matched := p.Name == pluginName || p.ID == pluginName || (p.Manifest != nil && p.Manifest.Name == pluginName)
		if !matched {
			continue
		}
		if p.Enabled != nil {
			return *p.Enabled, true
		}
		if p.IsEnabled != nil {
			return *p.IsEnabled, true
		}
		if p.Disabled != nil {
			return !*p.Disabled, true
		}
		// Proto3 omits false booleans: only infer disabled when another entry explicitly exposes enabled/isEnabled.
		// If no entry exposes that schema, we cannot distinguish omitted enabled=false from disabled=false; let caller fall back.
		if hasExplicitEnabledSchema {
			return false, true
		}
		return false, false
	}
	return false, false
}

// RefreshMCPServer requests LanguageServerService/RefreshMcpServers to restart a plugin MCP server.
func (c *LSClient) RefreshMCPServer(ctx context.Context, serverName string) error {
	if c == nil {
		return errors.New("language server client not configured")
	}
	req := map[string]any{}
	if strings.TrimSpace(serverName) != "" {
		req["serverName"] = strings.TrimSpace(serverName)
	}
	return c.call(ctx, "RefreshMcpServers", req, nil)
}

const (
	envelopeCompressed = 1
	envelopeEndStream  = 2
	maxEnvelopeBytes   = 64 << 20
)

func (c *LSClient) stream(ctx context.Context, method string, req any, onMsg func(json.RawMessage) error) error {
	if c == nil {
		return errors.New("language server client not configured")
	}
	body, err := json.Marshal(req)
	if err != nil {
		return err
	}
	frame := make([]byte, 5+len(body))
	binary.BigEndian.PutUint32(frame[1:5], uint32(len(body)))
	copy(frame[5:], body)
	hr, err := http.NewRequestWithContext(ctx, http.MethodPost, c.base+lsService+method, bytes.NewReader(frame))
	if err != nil {
		return err
	}
	hr.Header.Set("Content-Type", "application/connect+json")
	hr.Header.Set("Connect-Protocol-Version", "1")
	hr.Header.Set("x-codeium-csrf-token", c.token)
	res, err := c.hc.Do(hr)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		raw, _ := io.ReadAll(io.LimitReader(res.Body, 4096))
		e := &lsError{Code: res.Status}
		_ = json.Unmarshal(raw, e)
		return e
	}
	const maxReuseBuf = 256 << 10
	br := bufio.NewReaderSize(res.Body, 32*1024)
	var hdr [5]byte
	var reuseBuf []byte
	for {
		if _, err := io.ReadFull(br, hdr[:]); err != nil {
			if errors.Is(err, io.EOF) {
				return io.ErrUnexpectedEOF
			}
			return err
		}
		n := binary.BigEndian.Uint32(hdr[1:])
		if n > maxEnvelopeBytes {
			return fmt.Errorf("language server: %d-byte stream message", n)
		}
		var msg []byte
		if n <= maxReuseBuf {
			if cap(reuseBuf) < int(n) {
				reuseBuf = make([]byte, n)
			} else {
				reuseBuf = reuseBuf[:n]
			}
			msg = reuseBuf
		} else {
			msg = make([]byte, n)
		}
		if _, err := io.ReadFull(br, msg); err != nil {
			return err
		}
		if hdr[0]&envelopeCompressed != 0 {
			return errors.New("language server: compressed stream message")
		}
		if hdr[0]&envelopeEndStream != 0 {
			var end struct {
				Error *lsError `json:"error"`
			}
			if json.Unmarshal(msg, &end) == nil && end.Error != nil {
				return end.Error
			}
			return io.EOF
		}
		if err := onMsg(msg); err != nil {
			return err
		}
	}
}
