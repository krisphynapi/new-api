// 移植 Dubias（MIT，github.com/Ikaleio/dubias）shared/palette.ts 的指纹色图算法。
//
// 输入是任务的若干条回答（数字序列），输出是 12×12 的 sRGB hex 色格，行优先。
// 色图由数字指纹决定：指纹相近的模型，色格颜色组成也相近，用来在结果卡与
// 记录列表里当「模型身份图标」。颜色映射（projection/offset/gain 等）来自
// 上游冻结的 fingerprint_palette.json，本文件不做任何拟合，只做推断。
package fingerprint

import (
	"encoding/json"
	"fmt"
	"math"
)

// 与 shared/palette.ts 的常量一致。
const (
	paletteSize       = 12
	paletteInks       = 6
	paletteCoordinatesCount = 3*paletteInks + 6
	paletteCellsTotal = paletteSize * paletteSize
	paletteDeepCells  = 23
	paletteLightCells = 21
)

// fingerprintPalette 是 fingerprint_palette.json 的结构。
type fingerprintPalette struct {
	Schema     string `json:"schema"`
	ModelIds   []string `json:"model_ids"`
	Blocks     []fingerprintPaletteBlock `json:"blocks"`
	Center     []float64   `json:"center"`
	Projection [][]float64 `json:"projection"`
	Offset     []float64   `json:"offset"`
	Gain       []float64   `json:"gain"`
	InkFields  [][]float64 `json:"ink_fields"`
	ToneField  []float64   `json:"tone_field"`
	ToneBasis  [][]float64 `json:"tone_basis"`
}

type fingerprintPaletteBlock struct {
	Mean   []float64 `json:"mean"`
	Scale  []float64 `json:"scale"`
	Weight float64   `json:"weight"`
}

func paletteDot(a, b []float64) float64 {
	sum := 0.0
	for i := range a {
		sum += a[i] * b[i]
	}
	return sum
}

// paletteFeatures 与 fitTransform 一致：分块中心化、缩放、归一化后加权。
func paletteFeatures(numbers []float64, blocks []fingerprintPaletteBlock) []float64 {
	var out []float64
	for j, block := range PositionalFeatures(numbers) {
		params := blocks[j]
		scaled := make([]float64, len(block))
		for i, value := range block {
			scaled[i] = (value - params.Mean[i]) / params.Scale[i]
		}
		length := math.Max(math.Sqrt(paletteDot(scaled, scaled)), 1e-12)
		factor := math.Sqrt(params.Weight) / length
		for _, value := range scaled {
			out = append(out, value*factor)
		}
	}
	return out
}

// paletteCoordinates：多条回答的特征先平均，再投影出一组色图坐标。
func paletteCoordinates(answers [][]float64, palette *fingerprintPalette) []float64 {
	rows := make([][]float64, len(answers))
	for i, numbers := range answers {
		rows[i] = paletteFeatures(numbers, palette.Blocks)
	}
	centred := make([]float64, len(palette.Center))
	for i := range centred {
		sum := 0.0
		for _, row := range rows {
			sum += row[i]
		}
		centred[i] = sum/float64(len(rows)) - palette.Center[i]
	}
	coords := make([]float64, len(palette.Projection))
	for k, row := range palette.Projection {
		coords[k] = (paletteDot(row, centred) - palette.Offset[k]) * palette.Gain[k]
	}
	return coords
}

func oklchToLinearRgb(l, c, h float64) []float64 {
	rad := h * math.Pi / 180
	a := c * math.Cos(rad)
	b := c * math.Sin(rad)
	long := math.Pow(l+.3963377774*a+.2158037573*b, 3)
	medium := math.Pow(l-.1055613458*a-.0638541728*b, 3)
	short := math.Pow(l-.0894841775*a-1.2914855480*b, 3)
	return []float64{
		4.0767416621*long - 3.3077115913*medium + .2309699292*short,
		-1.2684380046*long + 2.6097574011*medium - .3413193965*short,
		-.0041960863*long - .7034186147*medium + 1.7076147010*short,
	}
}

func oklchInGamut(rgb []float64) bool {
	for _, value := range rgb {
		if value < -1e-4 || value > 1+1e-4 {
			return false
		}
	}
	return true
}

// paletteHex：OKLCH → sRGB hex；色度超出色域时二分压缩，明度与色相保持不变。
func paletteHex(l, c, h float64) string {
	if !oklchInGamut(oklchToLinearRgb(l, c, h)) {
		low, high := 0.0, c
		for step := 0; step < 16; step++ {
			middle := (low + high) / 2
			if oklchInGamut(oklchToLinearRgb(l, middle, h)) {
				low = middle
			} else {
				high = middle
			}
		}
		c = low
	}
	linear := oklchToLinearRgb(l, c, h)
	out := "#"
	for _, value := range linear {
		clamped := math.Min(1, math.Max(0, value))
		encoded := 12.92 * clamped
		if clamped > .0031308 {
			encoded = 1.055*math.Pow(clamped, 1/2.4) - .055
		}
		out += fmt.Sprintf("%02x", int(math.Round(encoded*255)))
	}
	return out
}

func paletteWrap(h float64) float64 {
	return math.Mod(math.Mod(h, 360)+360, 360)
}

// paletteTowards：把色相 h 朝 target 最多移动 amount 度。
func paletteTowards(h, target, amount float64) float64 {
	difference := paletteWrap(target-h+180) - 180
	sign := 1.0
	if difference < 0 {
		sign = -1
	}
	return h + sign*math.Min(math.Abs(difference), amount)
}

// paletteWarmth：橙黄色附近为 1，蓝紫方向衰减到 0。
func paletteWarmth(h float64) float64 {
	delta := (paletteWrap(h-75+180) - 180) / 50
	return math.Exp(-(delta * delta))
}

// paletteInkHue：坐标对的角度作为色相；100–140 度（橄榄/卡其）跳过，避免颜色发闷。
func paletteInkHue(x, y float64) float64 {
	t := paletteWrap(math.Atan2(y, x)*180/math.Pi) / 360 * 320
	if t < 100 {
		return t
	}
	return t + 40
}

// paletteTone：暖墨的暗格偏向红、其余偏向蓝（不往褐色走），亮格偏向黄。
func paletteTone(h, c float64, level int) string {
	switch level {
	case 0:
		base := h
		if h > 15 && h < 100 {
			base = paletteWrap(h - 35)
		} else {
			base = paletteTowards(h, 265, 15)
		}
		return paletteHex(.40, math.Min(c, .13), base)
	case 1:
		return paletteHex(.68+.1*paletteWarmth(h), c, h)
	default:
		return paletteHex(.89, c*.45, paletteTowards(h, 90, 10))
	}
}

// paletteCells：色格 hex，行优先。墨色按固定字段占格，色调坐标移动深浅格。
func paletteCells(coordinates []float64, palette *fingerprintPalette) []string {
	inks := make([]struct {
		hue, chroma, weight float64
	}, paletteInks)
	for k := 0; k < paletteInks; k++ {
		x, y, w := coordinates[3*k], coordinates[3*k+1], coordinates[3*k+2]
		inks[k].hue = paletteInkHue(x, y)
		inks[k].chroma = .05 + .17*math.Tanh(math.Hypot(x, y))
		inks[k].weight = 1.4*(.9*math.Tanh(w/1.2)+.6-1.2*float64(k)/(paletteInks-1))
	}
	pattern := make([]float64, paletteCellsTotal)
	for cell := range pattern {
		sum := 0.0
		for j, field := range palette.ToneBasis {
			sum += coordinates[3*paletteInks+j] * field[cell]
		}
		pattern[cell] = sum
	}
	squareSum := 0.0
	for _, value := range pattern {
		squareSum += value * value
	}
	spread := math.Max(math.Sqrt(squareSum/paletteCellsTotal), 1e-9)
	levels := make([]int, paletteCellsTotal)
	order := make([]int, paletteCellsTotal)
	for cell := range order {
		order[cell] = cell
	}
	keyOf := func(cell int) float64 {
		return .6*pattern[cell]/spread + .8*palette.ToneField[cell]
	}
	// 稳定排序：键相同保持格序，和 TS 的 Array.sort 一致。
	for i := 1; i < len(order); i++ {
		for j := i; j > 0 && keyOf(order[j]) < keyOf(order[j-1]); j-- {
			order[j], order[j-1] = order[j-1], order[j]
		}
	}
	for rank, cell := range order {
		switch {
		case rank < paletteDeepCells:
			levels[cell] = 0
		case rank < paletteCellsTotal-paletteLightCells:
			levels[cell] = 1
		default:
			levels[cell] = 2
		}
	}
	cells := make([]string, paletteCellsTotal)
	for cell := range cells {
		best := 0
		for k := 1; k < paletteInks; k++ {
			if inks[k].weight+palette.InkFields[k][cell] > inks[best].weight+palette.InkFields[best][cell] {
				best = k
			}
		}
		cells[cell] = paletteTone(inks[best].hue, inks[best].chroma, levels[cell])
	}
	return cells
}

// PaletteCellsFromJSON：把一次任务的回答转成指纹色图。
// 未过最低数字数门槛的回答不计入，与评分侧 diagnostics 的 accepted 规则一致；
// 没有任何合格回答时返回 nil，调用方按「无色图」处理。
func PaletteCellsFromJSON(paletteJSON []byte, outputs []Output) ([]string, error) {
	var palette fingerprintPalette
	if err := json.Unmarshal(paletteJSON, &palette); err != nil {
		return nil, fmt.Errorf("fingerprint: palette 数据无效: %w", err)
	}
	if len(palette.Blocks) == 0 || len(palette.Projection) != paletteCoordinatesCount {
		return nil, fmt.Errorf("fingerprint: palette 结构不完整")
	}
	var accepted [][]float64
	for _, o := range outputs {
		parsed := ParseNumbers(o.Text)
		minimum := 80
		if need := int(math.Ceil(float64(o.ExpectedCount) * 0.55)); need > minimum {
			minimum = need
		}
		if len(parsed) < minimum {
			continue
		}
		accepted = append(accepted, RequestedNumbers(parsed, o.ExpectedCount))
	}
	if len(accepted) == 0 {
		return nil, nil
	}
	coordinates := paletteCoordinates(accepted, &palette)
	cells := paletteCells(coordinates, &palette)
	if len(cells) != paletteCellsTotal {
		return nil, fmt.Errorf("fingerprint: palette 色格数量异常: %d", len(cells))
	}
	return cells, nil
}
