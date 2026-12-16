package bundle

import (
	"fmt"
	"io"
	"strconv"
	"strings"
	"unicode/utf8"

	"github.com/tdewolff/parse/v2"
	"github.com/tdewolff/parse/v2/css"
)

// Derive reserved native names from the emitter so new colors are protected
// without maintaining a second list of Antigravity variables.
var nativePropertyNames = func() map[string]string {
	d := newCSSDeclList(96)
	applyHostTokens(d, ModePalette{}, false)
	return d.lines
}()

func reservedProperty(name string) bool {
	if _, ok := nativePropertyNames[name]; ok {
		return true
	}
	for _, prefix := range []string{"--ag-", "--sk-", "--st-", "--color-", "--onyx-", "--vscode-", "--font-weight-"} {
		if strings.HasPrefix(name, prefix) {
			return true
		}
	}
	return false
}

// The lexer returns raw CSS escapes. Hex escapes consume up to six digits
// and an optional whitespace terminator (CRLF counts as one).
func cssUnescape(s string) string {
	if !strings.Contains(s, "\\") {
		return s
	}
	var out strings.Builder
	for len(s) > 0 {
		before, rest, found := strings.Cut(s, "\\")
		out.WriteString(before)
		if !found || rest == "" {
			break
		}
		n := 0
		for n < len(rest) && n < 6 && strings.ContainsRune("0123456789abcdefABCDEF", rune(rest[n])) {
			n++
		}
		if n == 0 {
			r, size := utf8.DecodeRuneInString(rest)
			if !strings.ContainsRune("\r\n\f", r) {
				out.WriteRune(r)
				s = rest[size:]
				continue
			}
		} else {
			code, _ := strconv.ParseUint(rest[:n], 16, 32)
			if code == 0 || !utf8.ValidRune(rune(code)) {
				code = utf8.RuneError
			}
			out.WriteRune(rune(code))
		}
		s = rest[n:]
		if strings.HasPrefix(s, "\r\n") {
			s = s[2:]
		} else if len(s) > 0 && strings.ContainsRune(" \t\n\r\f", rune(s[0])) {
			s = s[1:]
		}
	}
	return out.String()
}

func hasDisallowedScheme(s string) bool {
	colon := strings.IndexByte(s, ':')
	if colon <= 0 {
		return false
	}
	scheme := s[:colon]
	if scheme[0] < 'a' || scheme[0] > 'z' {
		return false
	}
	for i := 1; i < len(scheme); i++ {
		c := scheme[i]
		if !((c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c == '+' || c == '-' || c == '.') {
			return false
		}
	}
	return scheme != "data"
}

func externalCSSResource(raw string) bool {
	s := strings.TrimSpace(raw)
	// URLToken includes its argument verbatim, even leading comments.
	for strings.HasPrefix(s, "/*") {
		_, tail, ok := strings.Cut(s[2:], "*/")
		if !ok {
			return true
		}
		s = strings.TrimSpace(tail)
	}
	s = cssUnescape(strings.Trim(s, "\"'"))
	// Mirror WHATWG URL preprocessing: strip ASCII tabs/newlines anywhere and
	// trim C0 controls/spaces so escaped controls cannot hide a scheme.
	s = strings.NewReplacer("\n", "", "\r", "", "\t", "").Replace(s)
	s = strings.TrimFunc(s, func(r rune) bool { return r <= 0x20 })
	s = strings.ToLower(strings.ReplaceAll(s, "\\", "/"))
	return strings.HasPrefix(s, "//") || hasDisallowedScheme(s)
}

func hasTrailingEscape(s string) bool {
	n := 0
	for i := len(s) - 1; i >= 0 && s[i] == '\\'; i-- {
		n++
	}
	return n%2 == 1
}

type cssScope struct {
	close css.TokenType
	fn    string
	start int
}

func closedToken(text string, end byte) bool {
	if len(text) < 2 || text[len(text)-1] != end {
		return false
	}
	n := 0
	for i := len(text) - 2; i >= 0 && text[i] == '\\'; i-- {
		n++
	}
	return n%2 == 0
}

// A palette field is one declaration value. Stylesheets additionally allow
// rule blocks and declarations. Only icons.css may populate icon slots.
func scanThemeCSS(text string, value bool, icons map[string]bool) error {
	if text == "" {
		return nil
	}
	if strings.Contains(strings.ToLower(text), "</style") || strings.IndexByte(text, 0) >= 0 {
		return fmt.Errorf("invalid style text")
	}
	if value && (hasTrailingEscape(text) || hasTrailingEscape(strings.TrimSpace(text))) {
		return fmt.Errorf("dangling CSS escape")
	}
	input := parse.NewInputString(text)
	lexer := css.NewLexer(input)
	var scopes []cssScope
	var previous css.TokenType
	var property string
	atProperty := false
	for {
		kind, raw := lexer.Next()
		token := string(raw)
		if kind == css.ErrorToken {
			if err := lexer.Err(); err != io.EOF {
				return err
			}
			if len(scopes) > 0 {
				return fmt.Errorf("unclosed CSS block or function")
			}
			return nil
		}
		if kind == css.WhitespaceToken {
			continue
		}
		if kind == css.CommentToken {
			if len(token) < 4 || !strings.HasSuffix(token, "*/") {
				return fmt.Errorf("unterminated CSS comment")
			}
			continue
		}
		if value && (kind == css.SemicolonToken || kind == css.LeftBraceToken || kind == css.RightBraceToken) {
			return fmt.Errorf("expected a single CSS value")
		}
		var parent cssScope
		if len(scopes) > 0 {
			parent = scopes[len(scopes)-1]
		}
		if kind == css.ColonToken && property != "" {
			if icons != nil && strings.HasPrefix(property, "--ag-ico-") {
				icons[property] = true
			} else if reservedProperty(property) {
				return fmt.Errorf("declares reserved %s, use palette.json or --theme-*", property)
			}
		}
		property = ""
		scope := cssScope{start: input.Offset()}
		switch kind {
		case css.BadURLToken, css.BadStringToken:
			return fmt.Errorf("invalid CSS string or URL")
		case css.IdentToken, css.CustomPropertyNameToken:
			name := cssUnescape(token)
			if atProperty && reservedProperty(name) {
				return fmt.Errorf("registers reserved %s", name)
			}
			if !value && (previous == css.LeftBraceToken || previous == css.SemicolonToken || previous == css.RightBraceToken || previous == css.ErrorToken) && strings.HasPrefix(name, "--") {
				property = name
			}
		case css.AtKeywordToken:
			name := strings.ToLower(cssUnescape(token))
			if name == "@import" {
				return fmt.Errorf("must not contain @import rules")
			}
			atProperty = name == "@property"
		case css.URLToken:
			if !closedToken(token, ')') || externalCSSResource(token[strings.IndexByte(token, '(')+1:len(token)-1]) {
				return fmt.Errorf("invalid or external URL")
			}
		case css.StringToken:
			if !closedToken(token, token[0]) {
				return fmt.Errorf("unterminated CSS string")
			}
			if (parent.fn == "url" || parent.fn == "image-set" || parent.fn == "-webkit-image-set" || parent.fn == "image" || parent.fn == "src") && externalCSSResource(token) {
				return fmt.Errorf("external image URL")
			}
		case css.FunctionToken:
			scope.fn = strings.ToLower(cssUnescape(strings.TrimSuffix(token, "(")))
			if scope.fn == "has" && previous == css.ColonToken {
				return fmt.Errorf("must not use expensive :has() selectors")
			}
			scope.close = css.RightParenthesisToken
		case css.LeftParenthesisToken:
			scope.close = css.RightParenthesisToken
		case css.LeftBracketToken:
			scope.close = css.RightBracketToken
		case css.LeftBraceToken:
			scope.close = css.RightBraceToken
		case css.RightParenthesisToken, css.RightBracketToken, css.RightBraceToken:
			if parent.close != kind {
				return fmt.Errorf("unmatched %s", token)
			}
			if parent.fn == "url" && externalCSSResource(text[parent.start:input.Offset()-1]) {
				return fmt.Errorf("external URL")
			}
			scopes = scopes[:len(scopes)-1]
		}
		if scope.close != 0 {
			scopes = append(scopes, scope)
		}
		if kind != css.AtKeywordToken {
			atProperty = false
		}
		previous = kind
	}
}
