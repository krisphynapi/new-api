package model

import "github.com/QuantumNous/new-api/common"

// FingerprintRecord 是一次模型指纹检测的公开结果。
//
// 字段取舍：
//   - group / model / 结论对外公开，用来沉淀「哪个分组下哪个模型长什么样」；
//   - user_id / username 只入库，接口永远不返回，页面上测试人一律不可见；
//   - candidates 存前若干名的 JSON 快照，参考库更新后旧记录不会跟着变脸。
type FingerprintRecord struct {
	Id             int     `json:"id" gorm:"primaryKey"`
	Group          string  `json:"group" gorm:"type:varchar(64);index"`
	Model          string  `json:"model" gorm:"type:varchar(128);index"`
	ModelDisplay   string  `json:"model_display" gorm:"type:varchar(128)"`
	Decision       string  `json:"decision" gorm:"type:varchar(32);index"`
	Prediction     string  `json:"prediction" gorm:"type:varchar(128)"`
	PredictionName string  `json:"prediction_name" gorm:"type:varchar(128)"`
	Probability    float64 `json:"probability"`
	UsedOutputs    int     `json:"used_outputs"`
	Candidates     string  `json:"candidates" gorm:"type:text"`
	Palette        string  `json:"palette" gorm:"type:text"`
	CreatedAt      int64   `json:"created_at" gorm:"index"`
	UserId         int     `json:"-" gorm:"index"`
	Username       string  `json:"-" gorm:"type:varchar(64)"`
}

func (FingerprintRecord) TableName() string {
	return "fingerprint_records"
}

func CreateFingerprintRecord(record *FingerprintRecord) error {
	if record.Candidates == "" {
		record.Candidates = "[]"
	}
	if record.Palette == "" {
		record.Palette = "[]"
	}
	return DB.Create(record).Error
}

// ListFingerprintRecords 返回公开列表。调用方只读公开字段，不读 UserId / Username。
func ListFingerprintRecords(limit, offset int, group, modelName string) ([]FingerprintRecord, int64, error) {
	if limit <= 0 || limit > 100 {
		limit = 30
	}
	if offset < 0 {
		offset = 0
	}
	query := DB.Model(&FingerprintRecord{})
	if group != "" {
		// group 是 SQL 保留字：PG 要双引号、MySQL 要反引号，走仓库统一的 commonGroupCol。
		query = query.Where(commonGroupCol+" = ?", group)
	}
	if modelName != "" {
		query = query.Where("model = ?", modelName)
	}
	var total int64
	if err := query.Count(&total).Error; err != nil {
		return nil, 0, err
	}
	var records []FingerprintRecord
	if err := query.Order("created_at DESC, id DESC").Limit(limit).Offset(offset).Find(&records).Error; err != nil {
		return nil, 0, err
	}
	return records, total, nil
}

// MarshalFingerprintCandidates 序列化候选快照；失败时退化为空数组，不阻断写库。
func MarshalFingerprintCandidates(candidates any) string {
	raw, err := common.Marshal(candidates)
	if err != nil {
		return "[]"
	}
	return string(raw)
}
