package metrics

import (
	"math"
	"math/bits"
	"strconv"

	"github.com/GaoGeng12138/AgyPrism/internal/shared"
)

func jsRound(x float64) float64 {
	if math.IsNaN(x) || math.IsInf(x, 0) {
		return x
	}
	return math.Floor(x + 0.5)
}

// isExactMidpointRoundDown returns true iff positive finite float64 x is an exact
// decimal midpoint (2k+1)/(2*10^digits) with even k, where strconv's round-half-to-even
// rounds down while JS Number.prototype.toFixed rounds away from zero.
func isExactMidpointRoundDown(x float64, digits int) bool {
	u := math.Float64bits(x)
	if u == 0 {
		return false
	}
	exp := int((u >> 52) & 0x7ff)
	frac := u & ((1 << 52) - 1)
	var mant uint64
	var e int
	if exp == 0 {
		mant = frac
		e = -1074
	} else {
		mant = (1 << 52) | frac
		e = exp - 1075
	}
	tz := bits.TrailingZeros64(mant)
	mant >>= uint(tz)
	e += tz
	// Exact midpoint iff x = mant * 2^(-(digits+1)), with k even iff (mant * 5^digits) % 4 == 1;
	// since 5^digits == 1 (mod 4) for all digits >= 0, this reduces to (mant & 3) == 1.
	return e == -(digits+1) && (mant&3) == 1
}

func appendToFixed(dst []byte, x float64, digits int) []byte {
	if x == 0 {
		x = 0
	}
	neg := x < 0
	if neg {
		x = -x
	}
	start := len(dst)
	if neg {
		dst = append(dst, '-')
	}
	numStart := len(dst)
	dst = strconv.AppendFloat(dst, x, 'f', digits, 64)
	if isExactMidpointRoundDown(x, digits) {
		// k is even, so the final digit is in {'0','2','4','6','8'} and incrementing never carries.
		dst[len(dst)-1]++
	}
	if neg {
		allZero := true
		for i := numStart; i < len(dst); i++ {
			if dst[i] != '0' && dst[i] != '.' {
				allZero = false
				break
			}
		}
		if allZero {
			copy(dst[start:], dst[numStart:])
			dst = dst[:len(dst)-1]
		}
	}
	return dst
}

func toFixed(x float64, digits int) string {
	if math.IsNaN(x) {
		return "NaN"
	}
	if math.IsInf(x, 0) || math.Abs(x) >= 1e21 {
		return shared.FormatJSNumber(x)
	}
	var stack [64]byte
	return string(appendToFixed(stack[:0], x, digits))
}

var pow10Fast = [...]float64{1, 10, 100, 1000}

func toFixedNum(x float64, digits int) float64 {
	if math.IsNaN(x) || math.IsInf(x, 0) || math.Abs(x) >= 1e21 {
		f, _ := strconv.ParseFloat(toFixed(x, digits), 64)
		return f
	}
	var stack [64]byte
	b := appendToFixed(stack[:0], x, digits)
	// Clinger fast path: integer mantissa <= 15 digits divided by exact pow10 is exact IEEE-754 float64.
	if digits >= 0 && digits < len(pow10Fast) && len(b) <= 18 {
		i := 0
		neg := false
		if len(b) > 0 && b[0] == '-' {
			neg = true
			i = 1
		}
		var mant uint64
		ndigits := 0
		ok := i < len(b)
		for ; i < len(b); i++ {
			c := b[i]
			if c == '.' {
				continue
			}
			if c < '0' || c > '9' {
				ok = false
				break
			}
			ndigits++
			if ndigits > 15 {
				ok = false
				break
			}
			mant = mant*10 + uint64(c-'0')
		}
		if ok {
			f := float64(mant) / pow10Fast[digits]
			if neg {
				f = -f
			}
			return f
		}
	}
	f, _ := strconv.ParseFloat(string(b), 64)
	return f
}

func toFixedSuffix(x float64, digits int, suffix byte) string {
	if math.IsNaN(x) || math.IsInf(x, 0) || math.Abs(x) >= 1e21 {
		return toFixed(x, digits) + string(suffix)
	}
	var stack [64]byte
	b := appendToFixed(stack[:0], x, digits)
	b = append(b, suffix)
	return string(b)
}

func jsNum(x float64) string {
	return shared.FormatJSNumber(x)
}
