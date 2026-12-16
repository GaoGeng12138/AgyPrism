package bundle

import (
	"fmt"
	"math"
	"strconv"
	"strings"

	"github.com/tdewolff/parse/v2"
	"github.com/tdewolff/parse/v2/css"
)

// Split only at top-level commas. CSS strings, URLs and nested color functions
// are single components even when they contain commas.
func cssList(text string) []string {
	input := parse.NewInputString(text)
	lex := css.NewLexer(input)
	var parts []string
	depth, start := 0, 0
	for {
		kind, _ := lex.Next()
		switch kind {
		case css.ErrorToken:
			return append(parts, strings.TrimSpace(text[start:]))
		case css.LeftParenthesisToken, css.FunctionToken:
			depth++
		case css.RightParenthesisToken:
			depth--
		case css.CommaToken:
			if depth == 0 {
				parts = append(parts, strings.TrimSpace(text[start:input.Offset()-1]))
				start = input.Offset()
			}
		}
	}
}

// Split top-level whitespace/comment-delimited components while keeping
// balanced parenthesized functions (including nested color-mix/calc) intact.
func cssComponents(text string) []string {
	input := parse.NewInputString(text)
	lex := css.NewLexer(input)
	var parts []string
	depth, start := 0, -1
	for {
		kind, raw := lex.Next()
		tokStart := input.Offset() - len(raw)
		switch kind {
		case css.ErrorToken:
			if start >= 0 {
				parts = append(parts, strings.TrimSpace(text[start:]))
			}
			return parts
		case css.WhitespaceToken, css.CommentToken:
			if depth == 0 && start >= 0 {
				parts = append(parts, strings.TrimSpace(text[start:tokStart]))
				start = -1
			}
		default:
			if start < 0 {
				start = tokStart
			}
			switch kind {
			case css.LeftParenthesisToken, css.FunctionToken:
				depth++
			case css.RightParenthesisToken:
				if depth > 0 {
					depth--
					if depth == 0 {
						parts = append(parts, strings.TrimSpace(text[start:input.Offset()]))
						start = -1
					}
				}
			}
		}
	}
}

type paintColor struct {
	r, g, b uint8
	a       float64
}

func literalPaint(s string) (paintColor, bool) {
	if strings.EqualFold(s, "transparent") {
		return paintColor{}, true
	}
	r, g, b, a, ok := parseRGBAColor(s)
	return paintColor{r, g, b, a}, ok
}

func paintValue(comp string, depth int) (paintColor, bool) {
	if depth > 4 {
		return paintColor{}, false
	}
	if name, body, ok := strings.Cut(comp, "("); ok && strings.HasSuffix(comp, ")") && strings.EqualFold(name, "color-mix") {
		return mixPaint(strings.TrimSuffix(body, ")"), depth+1)
	}
	return literalPaint(comp)
}

func parseMixPercent(s string) (float64, bool) {
	if !strings.HasSuffix(s, "%") {
		return 0, false
	}
	v, err := strconv.ParseFloat(s[:len(s)-1], 64)
	if err != nil || math.IsNaN(v) || v < 0 || v > 100 {
		return 0, false
	}
	return v / 100, true
}

// Resolve two literal sRGB colors with the CSS percentage rules, including
// both `<color> <pct>%` and `<pct>% <color>` ordering and nested color-mix.
func mixPaint(body string, depth int) (paintColor, bool) {
	parts := cssList(body)
	if len(parts) != 3 {
		return paintColor{}, false
	}
	space := strings.Fields(parts[0])
	if len(space) != 2 || !strings.EqualFold(space[0], "in") || !strings.EqualFold(space[1], "srgb") {
		return paintColor{}, false
	}
	parseArg := func(s string) (paintColor, float64, bool) {
		comps := cssComponents(s)
		switch len(comps) {
		case 1:
			c, ok := paintValue(comps[0], depth)
			return c, -1, ok
		case 2:
			if w, ok := parseMixPercent(comps[1]); ok {
				c, cok := paintValue(comps[0], depth)
				return c, w, cok
			}
			if w, ok := parseMixPercent(comps[0]); ok {
				c, cok := paintValue(comps[1], depth)
				return c, w, cok
			}
		}
		return paintColor{}, 0, false
	}
	x, p, ok := parseArg(parts[1])
	if !ok {
		return paintColor{}, false
	}
	y, q, ok := parseArg(parts[2])
	if !ok {
		return paintColor{}, false
	}
	if p < 0 && q < 0 {
		p, q = .5, .5
	} else if p < 0 {
		p = 1 - q
	} else if q < 0 {
		q = 1 - p
	}
	if p+q == 0 {
		return paintColor{}, false
	}
	weight := p*x.a + q*y.a
	if weight == 0 {
		return paintColor{}, true
	}
	r, g, b := blendRGB(x.r, x.g, x.b, p*x.a/weight, y.r, y.g, y.b)
	return paintColor{r, g, b, weight / math.Max(1, p+q)}, true
}

func paintStop(stop string) (paintColor, bool) {
	comps := cssComponents(stop)
	if len(comps) == 0 {
		return paintColor{}, false
	}
	return paintValue(comps[0], 0)
}

func gradientStops(comp string) ([]paintColor, bool) {
	name, args, fn := strings.Cut(comp, "(")
	if !fn || !strings.HasSuffix(comp, ")") {
		return nil, false
	}
	switch strings.TrimPrefix(strings.ToLower(name), "repeating-") {
	case "linear-gradient", "radial-gradient", "conic-gradient":
		var colors []paintColor
		for _, part := range cssList(strings.TrimSuffix(args, ")")) {
			if c, ok := paintStop(part); ok {
				colors = append(colors, c)
			}
		}
		return colors, true
	}
	return nil, false
}

// Parse one CSS background layer into bottom-to-top paint passes. A shorthand
// layer may combine a gradient with modifiers and a trailing base color
// (e.g. `linear-gradient(...) no-repeat #FFFFFF`); the base color sits below
// the gradient image.
func layerPasses(layer string) [][]paintColor {
	var base []paintColor
	var grad []paintColor
	hasGrad := false
	for _, comp := range cssComponents(layer) {
		if stops, ok := gradientStops(comp); ok {
			hasGrad = true
			grad = stops
			continue
		}
		if c, ok := paintValue(comp, 0); ok {
			base = append(base, c)
		}
	}
	var passes [][]paintColor
	if len(base) > 0 {
		passes = append(passes, base)
	}
	if hasGrad {
		passes = append(passes, grad)
	}
	return passes
}

// Composite bottom to top. Unknown backdrops cannot resolve a translucent
// overlay. Bound sample growth for many stacked gradients. This checks stops,
// not interpolated pixels or the geometric alignment of different gradients.
func controlBackgroundColors(value string, r, g, b uint8, known bool) []string {
	type rgb [3]uint8
	var samples []rgb
	if known {
		samples = []rgb{{r, g, b}}
	}
	composite := func(stops []paintColor) {
		var next []rgb
		for _, stop := range stops {
			if stop.a == 1 {
				next = append(next, rgb{stop.r, stop.g, stop.b})
			} else {
				for _, base := range samples {
					x, y, z := blendRGB(stop.r, stop.g, stop.b, stop.a, base[0], base[1], base[2])
					next = append(next, rgb{x, y, z})
					if len(next) >= 256 {
						break
					}
				}
			}
			if len(next) >= 256 {
				break
			}
		}
		samples = next
	}
	layers := cssList(value)
	for i := len(layers) - 1; i >= 0; i-- {
		passes := layerPasses(layers[i])
		if len(passes) == 0 {
			samples = nil
			continue
		}
		for _, stops := range passes {
			composite(stops)
		}
	}
	out := make([]string, 0, len(samples))
	for _, s := range samples {
		out = append(out, fmt.Sprintf("#%02X%02X%02X", s[0], s[1], s[2]))
	}
	return out
}
