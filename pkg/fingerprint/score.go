package fingerprint

import (
	"fmt"
	"math"
	"regexp"
	"sort"
	"strconv"
	"unicode"
)

const (
	valueMin    = 1
	valueMax    = 355
	fullDim     = valueMax - valueMin + 1
	smooth      = 0.5
	expectedMax = 1000
)

var positionalWeights = []float64{0.6, 0.15, 0.125, 0.125}

var positionalCentres = func() []float64 {
	out := make([]float64, 24)
	for i := range out {
		out[i] = 1 + float64(i)*354/23
	}
	return out
}()

var sequenceLags = []int{1, 2, 3, 5, 8, 13, 21, 34}

var numberRe = regexp.MustCompile(`\d+`)

// Output 是一条待评分的模型回答。
type Output struct {
	Text          string
	ExpectedCount int
}

// AnalysisResult 是单个候选模型的排名结果。
type AnalysisResult struct {
	Model       string   `json:"model"`
	DisplayName string   `json:"display_name"`
	Family      string   `json:"family"`
	FamilyName  string   `json:"family_name"`
	Score       float64  `json:"score"`
	Probability *float64 `json:"probability"`
}

// Diagnostic 描述一条回答的数字解析情况。
type Diagnostic struct {
	Index            int  `json:"index"`
	ParsedNumbers    int  `json:"parsed_numbers"`
	MinimumNumbers   int  `json:"minimum_numbers"`
	Accepted         bool `json:"accepted"`
	RawOutOfRangeCnt int  `json:"raw_out_of_range_count"`
}

// Sequence 是「像不像语言模型」的形态判据。
type Sequence struct {
	Autocorrelation float64 `json:"autocorrelation"`
	SmallStepShare  float64 `json:"small_step_share"`
	ModelLike       bool    `json:"model_like"`
}

// Evidence 是结论依据说明，前端直接展示。
type Evidence struct {
	Insufficient bool     `json:"insufficient"`
	Label        string   `json:"label"`
	Reason       string   `json:"reason"`
	Threshold    *float64 `json:"threshold"`
	Method       string   `json:"method"`
}

// Analysis 是一次检测的完整结论。
type Analysis struct {
	Method            string            `json:"method"`
	Decision          string            `json:"decision"`
	Prediction        string            `json:"prediction"`
	PredictionName    string            `json:"prediction_name"`
	FamilyPrediction  string            `json:"family_prediction,omitempty"`
	FamilyPredName    string            `json:"family_prediction_name"`
	UsedOutputs       int               `json:"used_outputs"`
	Diagnostics       []Diagnostic      `json:"diagnostics"`
	Sequence          *Sequence         `json:"sequence"`
	Results           []AnalysisResult  `json:"results"`
	RankingScore      float64           `json:"ranking_score"`
	Probability       *float64          `json:"probability"`
	ProbabilityStatus string            `json:"probability_status"`
	ProbabilityScope  *string           `json:"probability_scope,omitempty"`
	Evidence          Evidence          `json:"evidence"`
	ModelVersion      map[string]string `json:"model_version"`
	// Palette 是指纹色图的 144 个 sRGB hex 色格（行优先）。
	// 评分本身不需要它：由 PaletteCellsFromJSON 在任务收尾补算，前端拿去画身份图标。
	Palette []string `json:"palette,omitempty"`
}

// ParseNumbers 按「字母分隔的数字段」切分，取最长的一段，只保留 1–355。
func ParseNumbers(text string) []float64 {
	type span struct{ start, end int }
	spans := numberRe.FindAllStringIndex(text, -1)
	if len(spans) == 0 {
		return nil
	}
	var runs [][]float64
	current := make([]float64, 0, len(spans))
	prevEnd := 0
	for _, s := range spans {
		sep := text[prevEnd:s[0]]
		value, err := strconv.Atoi(text[s[0]:s[1]])
		if len(current) > 0 && hasLetter(sep) {
			runs = append(runs, current)
			current = make([]float64, 0, len(spans))
		}
		if err == nil && value >= valueMin && value <= valueMax {
			current = append(current, float64(value))
		}
		prevEnd = s[1]
	}
	if len(current) > 0 {
		runs = append(runs, current)
	}
	best := []float64{}
	for _, r := range runs {
		if len(r) > len(best) {
			best = r
		}
	}
	return best
}

func hasLetter(s string) bool {
	for _, r := range s {
		if unicode.IsLetter(r) {
			return true
		}
	}
	return false
}

// RequestedNumbers 截取前 expectedCount 个。
func RequestedNumbers(numbers []float64, expectedCount int) []float64 {
	if expectedCount <= 0 || expectedCount >= len(numbers) {
		return numbers
	}
	return numbers[:expectedCount]
}

// CountNumbers 生成 355 维直方图。
func CountNumbers(numbers []float64) []float64 {
	out := make([]float64, fullDim)
	for _, v := range numbers {
		idx := int(math.Floor(v)) - valueMin
		if idx >= 0 && idx < fullDim {
			out[idx]++
		}
	}
	return out
}

// HellingerFeature：平滑后开方，弱化长尾。
func HellingerFeature(counts []float64) []float64 {
	total := 0.0
	for _, c := range counts {
		total += c
	}
	total += smooth * float64(len(counts))
	out := make([]float64, len(counts))
	for i, c := range counts {
		out[i] = math.Sqrt((c + smooth) / total)
	}
	return out
}

// OrderedBlockFeature：四分块 + 末位数字，保留顺序与量级信息。
func OrderedBlockFeature(numbers []float64) []float64 {
	out := make([]float64, 0, 64+10)
	base := len(numbers) / 4
	remainder := len(numbers) % 4
	start := 0
	for b := 0; b < 4; b++ {
		size := base
		if b < remainder {
			size++
		}
		end := start + size
		if end > len(numbers) {
			end = len(numbers)
		}
		bins := make([]float64, 16)
		for i := range bins {
			bins[i] = smooth
		}
		for i := start; i < end; i++ {
			idx := int(math.Floor(((numbers[i] - valueMin) / fullDim) * 16))
			if idx < 0 {
				idx = 0
			}
			if idx > 15 {
				idx = 15
			}
			bins[idx]++
		}
		total := 0.0
		for _, c := range bins {
			total += c
		}
		if total <= 0 {
			total = 1
		}
		for _, c := range bins {
			out = append(out, math.Sqrt(c/total))
		}
		start = end
	}
	digits := make([]float64, 10)
	for i := range digits {
		digits[i] = smooth
	}
	for _, v := range numbers {
		digits[int(v)%10]++
	}
	total := 0.0
	for _, c := range digits {
		total += c
	}
	if total <= 0 {
		total = 1
	}
	for _, c := range digits {
		out = append(out, math.Sqrt(c/total))
	}
	return out
}

func dot(a, b []float64) float64 {
	sum := 0.0
	n := len(a)
	if len(b) < n {
		n = len(b)
	}
	for i := 0; i < n; i++ {
		sum += a[i] * b[i]
	}
	return sum
}

func meanOf(a []float64) float64 {
	if len(a) == 0 {
		return 0
	}
	sum := 0.0
	for _, v := range a {
		sum += v
	}
	return sum / float64(len(a))
}

func normalize(a []float64) []float64 {
	n := math.Max(math.Sqrt(dot(a, a)), 1e-12)
	out := make([]float64, len(a))
	for i, v := range a {
		out[i] = v / n
	}
	return out
}

// z 是整体标准化（除以 n 的总体标准差）。
func zScore(a []float64) []float64 {
	m := meanOf(a)
	s := 0.0
	for _, v := range a {
		s += (v - m) * (v - m)
	}
	s = math.Max(math.Sqrt(s/float64(len(a))), 1e-12)
	out := make([]float64, len(a))
	for i, v := range a {
		out[i] = (v - m) / s
	}
	return out
}

func columnMean(rows [][]float64) []float64 {
	if len(rows) == 0 {
		return nil
	}
	width := len(rows[0])
	out := make([]float64, width)
	for _, row := range rows {
		for j := 0; j < width && j < len(row); j++ {
			out[j] += row[j]
		}
	}
	for j := range out {
		out[j] /= float64(len(rows))
	}
	return out
}

func medianOf(a []float64) float64 {
	if len(a) == 0 {
		return 0
	}
	v := make([]float64, len(a))
	copy(v, a)
	sort.Float64s(v)
	i := len(v) / 2
	if len(v)%2 == 1 {
		return v[i]
	}
	return (v[i-1] + v[i]) / 2
}

func blocksOf(numbers []float64) [][]float64 {
	return [][]float64{HellingerFeature(CountNumbers(numbers)), OrderedBlockFeature(numbers)}
}

func transform(b [][]float64, params []Preprocessing) []float64 {
	out := make([]float64, 0, 128)
	for j, feature := range b {
		if j >= len(params) {
			break
		}
		p := params[j]
		scaled := make([]float64, len(feature))
		for i, v := range feature {
			scaled[i] = (v - p.Mean[i]) / p.Scale[i]
		}
		unit := normalize(scaled)
		weight := math.Sqrt(0.25)
		if j == 0 {
			weight = math.Sqrt(0.75)
		}
		for _, v := range unit {
			out = append(out, v*weight)
		}
	}
	return out
}

func centered(v []float64, p FeatureBank) []float64 {
	out := make([]float64, len(v))
	for i := range v {
		out[i] = (v[i] - p.FeatureMean[i]) / p.FeatureScale[i]
	}
	return out
}

// subtractBasis 扣除 nuisance 基上的投影分量。
func subtractBasis(v []float64, basis Mat) []float64 {
	var coefficients []float64
	for _, row := range basis {
		coefficients = append(coefficients, dot(v, row))
	}
	out := make([]float64, len(v))
	copy(out, v)
	for j, row := range basis {
		c := coefficients[j]
		for i := range out {
			out[i] -= c * row[i]
		}
	}
	return out
}

// Nearest 取与 x 最近的 7 条参考向量的平均距离。
func Nearest(x []float64, references Mat) float64 {
	xx := dot(x, x)
	distances := make([]float64, len(references))
	for i, r := range references {
		d := xx + dot(r, r) - 2*dot(x, r)
		if d < 0 {
			d = 0
		}
		distances[i] = d
	}
	sort.Float64s(distances)
	k := 7
	if len(distances) < k {
		k = len(distances)
	}
	return meanOf(distances[:k])
}

func baselineOf(b [][]float64, bank RankerBank) []float64 {
	h := bank.Hellinger
	o := bank.OrderedBlocks

	hUnit := normalize(subtractBasis(centered(b[0], h), h.NuisanceBasis))
	marginal := make([]float64, len(h.Centroids))
	for i, row := range h.Centroids {
		marginal[i] = dot(hUnit, row)
	}

	oCentered := centered(b[1], o)
	raw := normalize(oCentered)
	projected := normalize(subtractBasis(oCentered, o.NuisanceBasis))

	templates := make([]float64, len(o.Centroids))
	nuisance := make([]float64, len(o.Centroids))
	for i, row := range o.Centroids {
		best := math.Inf(-1)
		for _, env := range o.EnvironmentCentroids {
			if i >= len(env) {
				continue
			}
			if v := dot(raw, env[i]); v > best {
				best = v
			}
		}
		if math.IsInf(best, -1) {
			best = 0
		}
		templates[i] = best
		nuisance[i] = dot(projected, row)
	}

	tz := zScore(templates)
	nz := zScore(nuisance)
	ordered := make([]float64, len(tz))
	for i := range tz {
		ordered[i] = 0.5*tz[i] + 0.5*nz[i]
	}
	oz := zScore(ordered)
	mz := zScore(marginal)

	out := make([]float64, len(mz))
	for i := range out {
		out[i] = 0.5*mz[i] + 0.5*oz[i]
	}
	return out
}

// RankSharedNumbers 是该检测器的排名主流程。
func RankSharedNumbers(numbers [][]float64, artifact *Artifact) ([]float64, error) {
	a := &artifact.Ranker
	modelCount := len(artifact.ModelIds)

	features := make([][][]float64, len(numbers))
	for i, n := range numbers {
		features[i] = blocksOf(n)
	}
	ax := make([][]float64, len(numbers))
	for i, b := range features {
		ax[i] = transform(b, a.FullParams)
	}

	ldaRows := make([][]float64, len(numbers))
	for i, n := range numbers {
		head := n
		if len(head) > 128 {
			head = head[:128]
		}
		x := transform(blocksOf(head), a.HeadParams)
		row := make([]float64, len(a.LdaWeights))
		for k, weights := range a.LdaWeights {
			row[k] = dot(weights, x) + a.LdaBias[k]
		}
		ldaRows[i] = zScore(row)
	}

	l := zScore(columnMean(ldaRows))

	near := make([]float64, len(a.References))
	for i, ref := range a.References {
		scores := make([]float64, len(ax))
		for j, x := range ax {
			scores[j] = -Nearest(x, ref)
		}
		near[i] = medianOf(scores)
	}
	nearZ := zScore(near)

	baseRows := make([][]float64, len(numbers))
	for i, b := range features {
		baseRows[i] = baselineOf(b, a.Bank)
	}
	base := zScore(columnMean(baseRows))

	positionalRows := make([][]float64, len(numbers))
	for i, n := range numbers {
		positionalRows[i] = zScore(PositionalDecision(n, a.Positional))
	}
	posMean := columnMean(positionalRows)

	positional := zScore(posMean)
	combined := make([]float64, modelCount)
	for i := 0; i < modelCount; i++ {
		fv := 0.0
		if i < len(l) {
			fv += 0.5 * l[i]
		}
		if i < len(nearZ) {
			fv += 0.25 * nearZ[i]
		}
		if i < len(base) {
			fv += 0.25 * base[i]
		}
		combined[i] = fv
	}
	frequency := zScore(combined)
	ranking := make([]float64, modelCount)
	for i := range ranking {
		ranking[i] = float64(a.Blend.Frequency)*frequency[i] + float64(a.Blend.Positional)*positional[i]
	}

	for _, v := range ranking {
		if math.IsNaN(v) || math.IsInf(v, 0) {
			return nil, fmt.Errorf("排名计算产生无效数值")
		}
	}
	return ranking, nil
}

// PositionalDecision 是位置分支对每个模型的判别值。
func PositionalDecision(numbers []float64, head PositionalHead) []float64 {
	parts := PositionalFeatures(numbers)
	x := make([]float64, 0, 128)
	for j, block := range parts {
		if j >= len(head.Params) {
			break
		}
		p := head.Params[j]
		scaled := make([]float64, len(block))
		for i, v := range block {
			scaled[i] = (v - p.Mean[i]) / p.Scale[i]
		}
		length := math.Max(math.Sqrt(dot(scaled, scaled)), 1e-12)
		weight := 1.0
		if j < len(positionalWeights) {
			weight = math.Sqrt(positionalWeights[j])
		}
		for _, v := range scaled {
			x = append(x, v/length*weight)
		}
	}
	out := make([]float64, len(head.Weights))
	for k, row := range head.Weights {
		sum := head.Bias[k]
		for i := range row {
			if i < len(x) {
				sum += row[i] * x[i]
			}
		}
		out[k] = sum
	}
	return out
}

// PositionalFeatures 是位置分支的四段特征。
func PositionalFeatures(numbers []float64) [][]float64 {
	return [][]float64{
		HellingerFeature(CountNumbers(numbers)),
		OrderedBlockFeature(numbers),
		positionKernel(numbers),
		sequenceFeatures(numbers),
	}
}

func positionKernel(x []float64) []float64 {
	n := len(x)
	out := make([]float64, 34*3)
	if n == 0 {
		return out
	}
	for position, value := range x {
		t := (float64(position)+0.5)*2/float64(n) - 1
		basis := []float64{t, 0.5 * (3*t*t - 1), 0.5 * (5*t*t*t - 3*t)}
		features := make([]float64, 0, 34)
		for _, centre := range positionalCentres {
			features = append(features, math.Exp(-0.5*math.Pow((value-centre)/20, 2)))
		}
		digit := int(value) % 10
		for d := 0; d < 10; d++ {
			if d == digit {
				features = append(features, 1)
			} else {
				features = append(features, 0)
			}
		}
		for k, weight := range features {
			for j, b := range basis {
				out[k*3+j] += weight * b / float64(n)
			}
		}
	}
	return out
}

func centredTransitions(symbols []int, bins int) []float64 {
	joint := make([]float64, bins*bins)
	for i := range joint {
		joint[i] = smooth
	}
	total := float64(len(symbols)-1) + smooth*float64(bins*bins)
	if total <= 0 {
		total = 1
	}
	for i := 1; i < len(symbols); i++ {
		prev, cur := symbols[i-1], symbols[i]
		if prev < 0 || prev >= bins || cur < 0 || cur >= bins {
			continue
		}
		joint[prev*bins+cur]++
	}
	for i := range joint {
		joint[i] /= total
	}
	rows := make([]float64, bins)
	for a := 0; a < bins; a++ {
		for b := 0; b < bins; b++ {
			rows[a] += joint[a*bins+b]
		}
	}
	columns := make([]float64, bins)
	for b := 0; b < bins; b++ {
		for a := 0; a < bins; a++ {
			columns[b] += joint[a*bins+b]
		}
	}
	out := make([]float64, len(joint))
	for i, v := range joint {
		out[i] = v - rows[i/bins]*columns[i%bins]
	}
	return out
}

func sequenceFeatures(x []float64) []float64 {
	n := len(x)
	out := make([]float64, 0, 160)
	if n == 0 {
		return out
	}
	m := meanOf(x)
	variance := 0.0
	for _, v := range x {
		variance += (v - m) * (v - m)
	}
	sd := math.Max(math.Sqrt(variance/float64(n)), 1)
	s := make([]float64, n)
	for i, v := range x {
		s[i] = (v - m) / sd
	}

	for _, lag := range sequenceLags {
		count := n - lag
		if count <= 0 {
			continue
		}
		d := make([]float64, count)
		for i := 0; i < count; i++ {
			d[i] = x[i+lag] - x[i]
		}
		corr := 0.0
		for i := 0; i < count; i++ {
			corr += s[i+lag] * s[i]
		}
		corr /= float64(count)

		absSum := 0.0
		for _, v := range d {
			absSum += math.Abs(v)
		}
		absMean := absSum / float64(count)

		pos, zero, small5, small20 := 0, 0, 0, 0
		for _, v := range d {
			if v > 0 {
				pos++
			}
			if v == 0 {
				zero++
			}
			if math.Abs(v) <= 5 {
				small5++
			}
			if math.Abs(v) <= 20 {
				small20++
			}
		}
		fc := float64(count)
		out = append(out, corr, absMean/355, float64(pos)/fc, float64(zero)/fc,
			float64(small5)/fc, float64(small20)/fc)
	}

	buckets8 := make([]int, n)
	for i, v := range x {
		b := int(math.Floor((v - valueMin) * 8 / fullDim))
		if b < 0 {
			b = 0
		}
		if b > 7 {
			b = 7
		}
		buckets8[i] = b
	}
	out = append(out, centredTransitions(buckets8, 8)...)

	digits := make([]int, n)
	for i, v := range x {
		digits[i] = int(v) % 10
	}
	out = append(out, centredTransitions(digits, 10)...)

	if n >= 2 {
		difference := make([]float64, n-1)
		zStep := make([]float64, n-1)
		for i := 0; i < n-1; i++ {
			difference[i] = x[i+1] - x[i]
			zStep[i] = math.Abs(s[i+1] - s[i])
		}
		sign, same, sameDigit, stepGt1, stepGt2 := 0, 0, 0, 0, 0
		for i := 0; i < n-2; i++ {
			if signOf(difference[i+1]) == signOf(difference[i]) {
				sign++
			}
			if difference[i+1] == difference[i] {
				same++
			}
		}
		for i := 0; i < n-1; i++ {
			if int(x[i])%10 == int(x[i+1])%10 {
				sameDigit++
			}
			if zStep[i] > 1 {
				stepGt1++
			}
			if zStep[i] > 2 {
				stepGt2++
			}
		}
		denom2 := float64(n - 2)
		if denom2 <= 0 {
			denom2 = 1
		}
		out = append(out, float64(sign)/denom2, float64(same)/denom2,
			float64(sameDigit)/float64(n-1), float64(stepGt1)/float64(n-1), float64(stepGt2)/float64(n-1))
	}

	buckets16 := make([]int, n)
	for i, v := range x {
		b := int(math.Floor((v - valueMin) * 16 / fullDim))
		if b < 0 {
			b = 0
		}
		if b > 15 {
			b = 15
		}
		buckets16[i] = b
	}
	for _, width := range []int{4, 8, 16} {
		if n-width+1 <= 0 {
			out = append(out, 0)
			continue
		}
		sum := 0.0
		for i := 0; i+width <= n; i++ {
			seen := make(map[int]struct{}, width)
			for _, b := range buckets16[i : i+width] {
				seen[b] = struct{}{}
			}
			sum += float64(len(seen)) / float64(width)
		}
		out = append(out, sum/float64(n-width+1))
	}
	return out
}

func signOf(v float64) int {
	if v > 0 {
		return 1
	}
	if v < 0 {
		return -1
	}
	return 0
}

func nearbyPairShare(numbers []float64) float64 {
	closeCount, pairs := 0, 0
	for lag := 1; lag <= 3; lag++ {
		for i := lag; i < len(numbers); i++ {
			if math.Abs(numbers[i]-numbers[i-lag]) <= 20 {
				closeCount++
			}
			pairs++
		}
	}
	if pairs == 0 {
		return 0
	}
	return float64(closeCount) / float64(pairs)
}

func sequenceShape(numbers [][]float64) *Sequence {
	type shape struct{ autocorrelation, smallStep float64 }
	shapes := make([]shape, len(numbers))
	for i, n := range numbers {
		if len(n) < 2 {
			shapes[i] = shape{autocorrelation: 1, smallStep: 1}
			continue
		}
		m := meanOf(n)
		variance := 0.0
		for _, v := range n {
			variance += (v - m) * (v - m)
		}
		variance /= float64(len(n))
		autocorrelation := 1.0
		if variance != 0 {
			sum := 0.0
			for j := 0; j < len(n)-1; j++ {
				sum += (n[j+1] - m) * (n[j] - m)
			}
			autocorrelation = sum / float64(len(n)-1) / variance
		}
		steps := 0
		for j := 0; j < len(n)-1; j++ {
			if math.Abs(n[j+1]-n[j]) <= 20 {
				steps++
			}
		}
		shapes[i] = shape{autocorrelation: autocorrelation, smallStep: float64(steps) / float64(len(n)-1)}
	}
	autocorrelations := make([]float64, len(shapes))
	smallSteps := make([]float64, len(shapes))
	for i, s := range shapes {
		autocorrelations[i] = s.autocorrelation
		smallSteps[i] = s.smallStep
	}
	pairShares := make([]float64, len(numbers))
	for i, n := range numbers {
		pairShares[i] = nearbyPairShare(n)
	}
	ac := medianOf(autocorrelations)
	ss := medianOf(smallSteps)
	ps := medianOf(pairShares)
	modelLike := ac <= -0.23 || ss <= 0.05 || ps <= 0.07
	return &Sequence{Autocorrelation: ac, SmallStepShare: ss, ModelLike: modelLike}
}

// CalibrateRanking 用温度 softmax 给出闭集相对概率。
func CalibrateRanking(ranking []float64, artifact *Artifact) []float64 {
	head := artifact.Calibration
	if head == nil {
		return nil
	}
	binding := head.Binding
	if head.Schema != "shared-confidence-v2" || head.Method != "ranking-temperature" ||
		math.IsNaN(head.Tau) || head.Tau < 0.001 || head.Tau > 1000 ||
		binding.BaseSha256 != artifact.BaseSha256 ||
		binding.ReferenceSha256 != artifact.SourceReferenceSha256 ||
		len(binding.ModelIds) != len(ranking) || len(ranking) != len(artifact.ModelIds) {
		return nil
	}
	for i, id := range binding.ModelIds {
		if id != artifact.ModelIds[i] {
			return nil
		}
	}
	maxLogit := math.Inf(-1)
	weights := make([]float64, len(ranking))
	for i, score := range ranking {
		w := head.Tau * score
		weights[i] = w
		if w > maxLogit {
			maxLogit = w
		}
	}
	sum := 0.0
	for i := range weights {
		weights[i] = math.Exp(weights[i] - maxLogit)
		sum += weights[i]
	}
	for i := range weights {
		weights[i] /= sum
	}
	return weights
}

// Analyze 复刻 analyzeSharedOutputs 的全部判定分支。
func Analyze(outputs []Output, bank *Bank, artifact *Artifact, allowPartial bool) (*Analysis, error) {
	if !Supports(bank, artifact) {
		return nil, fmt.Errorf("参考库与检测器不匹配，需重新训练或更新数据源")
	}
	parsed := make([][]float64, len(outputs))
	for i, o := range outputs {
		parsed[i] = ParseNumbers(o.Text)
	}
	diagnostics := make([]Diagnostic, len(outputs))
	scored := make([][]float64, len(outputs))
	used := 0
	for i, o := range outputs {
		minimum := 80
		if need := int(math.Ceil(float64(o.ExpectedCount) * 0.55)); need > minimum {
			minimum = need
		}
		rawMatches := numberRe.FindAllString(o.Text, -1)
		outOfRange := 0
		for _, m := range rawMatches {
			if v, err := strconv.Atoi(m); err == nil && (v < valueMin || v > valueMax) {
				outOfRange++
			}
		}
		accepted := len(parsed[i]) >= minimum
		if accepted {
			used++
		}
		diagnostics[i] = Diagnostic{
			Index: i, ParsedNumbers: len(parsed[i]), MinimumNumbers: minimum,
			Accepted: accepted, RawOutOfRangeCnt: outOfRange,
		}
		scored[i] = RequestedNumbers(parsed[i], o.ExpectedCount)
	}

	var accepted [][]float64
	for i := range scored {
		if diagnostics[i].Accepted {
			accepted = append(accepted, scored[i])
		}
	}
	var sequence *Sequence
	if used > 0 {
		sequence = sequenceShape(accepted)
	}

	analysis := &Analysis{
		Method:            "shared-detector-v2",
		UsedOutputs:       used,
		Diagnostics:       diagnostics,
		Sequence:          sequence,
		ProbabilityStatus: "unavailable",
		FamilyPredName:    "",
		ModelVersion:      map[string]string{"base_sha256": artifact.BaseSha256},
	}

	notModel := func() *Analysis {
		out := *analysis
		out.Decision = "not_model"
		out.Prediction = ""
		out.PredictionName = "不像语言模型回答"
		out.Results = []AnalysisResult{}
		out.Evidence = Evidence{Insufficient: true, Label: "不像语言模型回答",
			Reason: "相邻数字的变化方式与参考库中的语言模型回答不同，常见于程序生成、排序或打乱顺序的数字。未生成排名。",
			Method: "sequence-shape"}
		return &out
	}

	if allowPartial && used > 0 && used < 3 && len(outputs) <= 3 {
		if sequence != nil && !sequence.ModelLike {
			return notModel(), nil
		}
		ranking, err := RankSharedNumbers(accepted, artifact)
		if err != nil {
			return nil, err
		}
		results := orderResults(ranking, bank, artifact, nil)
		out := *analysis
		out.Method = "shared-ranker-partial-v1"
		out.Decision = "partial"
		out.Prediction = results[0].Model
		out.PredictionName = results[0].DisplayName
		out.FamilyPrediction = results[0].Family
		out.FamilyPredName = results[0].FamilyName
		out.Results = results
		out.RankingScore = ranking[firstIndex(ranking)]
		out.Evidence = Evidence{Insufficient: true, Label: "部分样本排名",
			Reason: fmt.Sprintf("使用 %d/3 条有效回答生成排名。补齐三条有效回答后才能计算置信度。", used),
			Method: "partial-sample-ranking"}
		return &out, nil
	}

	if len(outputs) != 3 || used != 3 {
		out := *analysis
		out.Decision = "unscorable"
		out.Prediction = ""
		out.PredictionName = "暂不可评分"
		out.Results = []AnalysisResult{}
		out.Evidence = Evidence{Insufficient: true, Label: "需要三条完整回答",
			Reason: fmt.Sprintf("当前有 %d/%d 条有效回答。请补齐原来的三条回答后重新检测。", used, len(outputs)),
			Method: "complete-three-answers"}
		return &out, nil
	}
	if sequence == nil || !sequence.ModelLike {
		return notModel(), nil
	}

	ranking, err := RankSharedNumbers(scored, artifact)
	if err != nil {
		return nil, err
	}
	probabilities := CalibrateRanking(ranking, artifact)
	results := orderResults(ranking, bank, artifact, probabilities)
	best := results[0]
	out := *analysis
	if probabilities != nil {
		out.ProbabilityStatus = "reference_calibrated"
		scope := "reference-closed-set"
		out.ProbabilityScope = &scope
		p := best.Probability
		out.Probability = p
		out.Evidence = Evidence{Insufficient: true, Label: "库内校准排名",
			Reason: "置信度是参考库内的闭集相对概率，不包含库外模型。",
			Method: "reference-calibrated-ranking"}
	} else {
		out.Evidence = Evidence{Insufficient: true, Label: "未校准排名",
			Reason: "校准参数与当前检测器不匹配，置信度不可用。候选顺序由排名分数决定。",
			Method: "uncalibrated-ranking"}
	}
	out.Decision = "scored"
	out.Prediction = best.Model
	out.PredictionName = best.DisplayName
	out.FamilyPrediction = best.Family
	out.FamilyPredName = best.FamilyName
	out.Results = results
	out.RankingScore = ranking[firstIndex(ranking)]
	return &out, nil
}

func firstIndex(ranking []float64) int {
	best := 0
	for i, v := range ranking {
		if v > ranking[best] {
			best = i
		}
	}
	return best
}

func orderResults(ranking []float64, bank *Bank, artifact *Artifact, probabilities []float64) []AnalysisResult {
	count := len(artifact.ModelIds)
	order := make([]int, count)
	for i := range order {
		order[i] = i
	}
	// 排名分数降序；同分按模型 id 稳定排序。
	// 比较的是 order 里的模型下标对应的分数（ranking[order[a]]），
	// 直接写 ranking[a] 会退化成按位置比较，排序等于没排。
	sort.SliceStable(order, func(a, b int) bool { return ranking[order[a]] > ranking[order[b]] })
	out := make([]AnalysisResult, 0, count)
	for _, i := range order {
		var model BankModel
		if i < len(bank.Models) {
			model = bank.Models[i]
		}
		result := AnalysisResult{
			Model: artifact.ModelIds[i], DisplayName: model.DisplayName,
			Family: model.Family, FamilyName: model.FamilyName, Score: ranking[i],
		}
		if probabilities != nil && i < len(probabilities) {
			p := probabilities[i]
			result.Probability = &p
		}
		out = append(out, result)
	}
	return out
}
