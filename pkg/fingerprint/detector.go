// Package fingerprint 移植 Dubias（MIT）的服务端评分算法。
//
// 页面不再在前端跑检测：前端只提交任务，采样与评分都在服务端完成。
// 算法必须与 web/src/features/fingerprint/vendor/shared 逐位一致，
// 否则同一段回答在页面端与服务端会得出不同名次。
package fingerprint

import (
	"encoding/binary"
	"encoding/json"
	"fmt"
	"math"
	"os"
	"sync"
)

type (
	// F32 是 detector 二进制里被编码成 {"$f32":offset,"n":length} 的数组。
	F32  []float64
	Mat  = []F32
	Mat3 = [][]F32
)

// f32Pool 保存解码时展开的 float 池；UnmarshalJSON 从这里切片。
type f32Pool struct {
	vals []float32
}

var (
	poolMu  sync.Mutex
	curPool *f32Pool
)

// UnmarshalJSON 接受 `[]`（空数组不参与 $f32 编码）与 `{"$f32":n,"n":len}` 两种形态。
func (f *F32) UnmarshalJSON(data []byte) error {
	trimmed := string(data)
	if trimmed == "null" {
		*f = nil
		return nil
	}
	if trimmed == "[]" {
		*f = F32{}
		return nil
	}
	var ref struct {
		Offset int `json:"$f32"`
		N      int `json:"n"`
	}
	if err := json.Unmarshal(data, &ref); err != nil {
		return fmt.Errorf("fingerprint: 非法数值数组: %w", err)
	}
	p := curPool
	if p == nil {
		return fmt.Errorf("fingerprint: 数值池未初始化")
	}
	if ref.Offset < 0 || ref.N < 0 || ref.Offset+ref.N > len(p.vals) {
		return fmt.Errorf("fingerprint: 数值越界 offset=%d n=%d total=%d", ref.Offset, ref.N, len(p.vals))
	}
	out := make(F32, ref.N)
	for i := 0; i < ref.N; i++ {
		out[i] = float64(p.vals[ref.Offset+i])
	}
	*f = out
	return nil
}

// Preprocessing 是一组逐维标准化参数。
type Preprocessing struct {
	Mean  F32 `json:"mean"`
	Scale F32 `json:"scale"`
}

// FeatureBank 是参考库的投影基。
type FeatureBank struct {
	FeatureMean          F32  `json:"feature_mean"`
	FeatureScale         F32  `json:"feature_scale"`
	NuisanceBasis        Mat  `json:"nuisance_basis"`
	Centroids            Mat  `json:"centroids"`
	EnvironmentCentroids Mat3 `json:"environment_centroids"`
	Weight               F64  `json:"weight"`
}

// F64 兼容 detector 把标量保留为 JSON number、也可能放进 $f32 的两种情况。
type F64 float64

func (v *F64) UnmarshalJSON(data []byte) error {
	if len(data) > 0 && data[0] == '{' {
		var ref struct {
			Offset int `json:"$f32"`
			N      int `json:"n"`
		}
		if err := json.Unmarshal(data, &ref); err != nil {
			return err
		}
		p := curPool
		if p == nil || ref.N == 0 || ref.Offset >= len(p.vals) {
			*v = 0
			return nil
		}
		*v = F64(p.vals[ref.Offset])
		return nil
	}
	var raw float64
	if err := json.Unmarshal(data, &raw); err != nil {
		return err
	}
	*v = F64(raw)
	return nil
}

// RankerBank 是两套特征各自的参考库。
type RankerBank struct {
	Hellinger     FeatureBank `json:"hellinger"`
	OrderedBlocks FeatureBank `json:"ordered_blocks"`
}

// Blend 是频率分支与位置分支的融合权重。
type Blend struct {
	Frequency  F64 `json:"frequency"`
	Positional F64 `json:"positional"`
}

// PositionalHead 是位置分支的线性判别头。
type PositionalHead struct {
	Params  []Preprocessing `json:"params"`
	Weights Mat             `json:"weights"`
	Bias    F32             `json:"bias"`
}

// Ranker 是排名所需的全量参数。
type Ranker struct {
	HeadParams []Preprocessing `json:"head_params"`
	FullParams []Preprocessing `json:"full_params"`
	LdaWeights Mat             `json:"lda_weights"`
	LdaBias    F32             `json:"lda_bias"`
	References Mat3            `json:"references"`
	Bank       RankerBank      `json:"bank"`
	Blend      Blend           `json:"blend"`
	Positional PositionalHead  `json:"positional"`
}

// Calibration 是闭集置信度的 softmax 温度。
type Calibration struct {
	Schema  string  `json:"schema"`
	Method  string  `json:"method"`
	Tau     float64 `json:"tau"`
	Run     string  `json:"calibration_run"`
	Binding struct {
		BaseSha256      string   `json:"base_sha256"`
		ReferenceSha256 string   `json:"reference_sha256"`
		ModelIds        []string `json:"model_ids"`
	} `json:"binding"`
}

// Artifact 是 shared_detector.bin 解出来的完整检测器。
type Artifact struct {
	Schema                string       `json:"schema"`
	SourceRun             string       `json:"source_run"`
	BaseSha256            string       `json:"base_sha256"`
	SourceReferenceSha256 string       `json:"source_reference_sha256"`
	BankBuiltAt           string       `json:"bank_built_at"`
	ModelIds              []string     `json:"model_ids"`
	ResponseCounts        F32          `json:"response_counts"`
	CalibrationSha256     *string      `json:"calibration_sha256"`
	Calibration           *Calibration `json:"calibration"`
	Ranker                Ranker       `json:"ranker"`
}

// DecodeArtifact 读取 `data/shared_detector.bin`。
// 布局：u32 小端 header 长度、UTF-8 JSON header、补零到 4 字节、按位平面分组的 float32。
func DecodeArtifact(data []byte) (*Artifact, error) {
	if len(data) < 8 {
		return nil, fmt.Errorf("fingerprint: detector 太短")
	}
	headerLen := int(binary.LittleEndian.Uint32(data[0:4]))
	start := (4 + headerLen + 3) / 4 * 4
	if headerLen <= 0 || start > len(data) {
		return nil, fmt.Errorf("fingerprint: detector header 非法")
	}
	count := (len(data) - start) / 4
	floats := make([]float32, count)
	raw := make([]byte, count*4)
	for i := 0; i < count; i++ {
		for b := 0; b < 4; b++ {
			raw[i*4+b] = data[start+b*count+i]
		}
	}
	for i := 0; i < count; i++ {
		floats[i] = math.Float32frombits(binary.LittleEndian.Uint32(raw[i*4 : i*4+4]))
	}

	poolMu.Lock()
	curPool = &f32Pool{vals: floats}
	poolMu.Unlock()
	defer func() {
		poolMu.Lock()
		curPool = nil
		poolMu.Unlock()
	}()

	var artifact Artifact
	if err := json.Unmarshal(data[4:4+headerLen], &artifact); err != nil {
		return nil, fmt.Errorf("fingerprint: detector header 解析失败: %w", err)
	}
	if artifact.Schema != "shared-detector-v2" {
		return nil, fmt.Errorf("fingerprint: 未知 detector schema %q", artifact.Schema)
	}
	return &artifact, nil
}

// LoadArtifact 从磁盘读取检测器。
func LoadArtifact(path string) (*Artifact, error) {
	data, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}
	return DecodeArtifact(data)
}

// BankModel 是 bundle.json 里的模型条目（只用展示字段）。
type BankModel struct {
	Id          string `json:"id"`
	DisplayName string `json:"display_name"`
	Family      string `json:"family"`
	FamilyName  string `json:"family_name"`
	ResponseCnt int    `json:"response_count"`
}

// Bank 是 bundle.json 的参考库清单。
type Bank struct {
	Schema  string      `json:"schema"`
	BuiltAt string      `json:"built_at"`
	Models  []BankModel `json:"models"`
}

// LoadBank 从磁盘读取 bundle.json。
func LoadBank(path string) (*Bank, error) {
	data, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}
	var bank Bank
	if err := json.Unmarshal(data, &bank); err != nil {
		return nil, fmt.Errorf("fingerprint: bundle 解析失败: %w", err)
	}
	return &bank, nil
}

// Supports 校验参考库与检测器是否同源。
func Supports(bank *Bank, artifact *Artifact) bool {
	if bank.BuiltAt != artifact.BankBuiltAt || len(bank.Models) != len(artifact.ModelIds) {
		return false
	}
	for i, m := range bank.Models {
		if m.Id != artifact.ModelIds[i] || m.ResponseCnt != int(artifact.ResponseCounts[i]) {
			return false
		}
	}
	return true
}
