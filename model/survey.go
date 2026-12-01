/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
package model

import (
	"errors"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"gorm.io/gorm"
)

// 问卷状态（spec 251）
const (
	SurveyStatusDraft  = "draft"  // 草稿：仅管理员可见
	SurveyStatusActive = "active" // 进行中：用户可填写
	SurveyStatusClosed = "closed" // 已结束：用户只读
)

// 题目类型（spec 251 + 题型扩展）
const (
	SurveyQuestionSingle   = "single"   // 单选
	SurveyQuestionMulti    = "multi"    // 多选
	SurveyQuestionText     = "text"     // 填空（短文本）
	SurveyQuestionRating   = "rating"   // 评分 1-5
	SurveyQuestionNPS      = "nps"      // 净推荐值 0-10
	SurveyQuestionDate     = "date"     // 日期
	SurveyQuestionSelect   = "select"   // 下拉选择
	SurveyQuestionLongText = "longtext" // 简答（多行长文本）
)

// 需要选项的题型
func surveyTypeNeedsOptions(t string) bool {
	return t == SurveyQuestionSingle || t == SurveyQuestionMulti || t == SurveyQuestionSelect
}

// Survey 是一份问卷。
type Survey struct {
	Id int `json:"id" gorm:"primaryKey;autoIncrement"`

	Title       string `json:"title" gorm:"type:varchar(200);not null"`
	Description string `json:"description" gorm:"type:text"`

	// Status 见 SurveyStatus* 常量。
	Status string `json:"status" gorm:"type:varchar(16);index;default:'draft'"`

	// AllowMultiple 是否允许修改已提交的回答。
	AllowMultiple bool `json:"allow_multiple" gorm:"not null;default:false"`

	CreatedBy int   `json:"created_by" gorm:"index"`
	CreatedAt int64 `json:"created_at" gorm:"bigint;not null;default:0"`
	UpdatedAt int64 `json:"updated_at" gorm:"bigint;not null;default:0"`

	// Questions 仅在读写详情时填充，不落库。
	Questions []*SurveyQuestion `json:"questions,omitempty" gorm:"-"`
}

func (s *Survey) BeforeCreate(tx *gorm.DB) error {
	_ = tx
	now := common.GetTimestamp()
	if s.CreatedAt == 0 {
		s.CreatedAt = now
	}
	s.UpdatedAt = now
	return nil
}

func (s *Survey) BeforeUpdate(tx *gorm.DB) error {
	_ = tx
	s.UpdatedAt = common.GetTimestamp()
	return nil
}

// SurveyQuestion 是问卷里的一道题。
type SurveyQuestion struct {
	Id       int `json:"id" gorm:"primaryKey;autoIncrement"`
	SurveyId int `json:"survey_id" gorm:"index;not null"`

	Title string `json:"title" gorm:"type:varchar(500);not null"`

	// Type 见 SurveyQuestion* 常量。
	Type string `json:"type" gorm:"type:varchar(16);not null;default:'single'"`

	// Options 选择项（JSON 字符串数组），填空题为空。
	Options string `json:"options" gorm:"type:text"`

	Required bool `json:"required" gorm:"not null;default:false"`

	SortOrder int `json:"sort_order" gorm:"not null;default:0"`
}

// OptionList 返回题目选项数组。
func (q *SurveyQuestion) OptionList() []string {
	if strings.TrimSpace(q.Options) == "" {
		return nil
	}
	var list []string
	if err := common.UnmarshalJsonStr(q.Options, &list); err != nil {
		return nil
	}
	out := make([]string, 0, len(list))
	for _, item := range list {
		if trimmed := strings.TrimSpace(item); trimmed != "" {
			out = append(out, trimmed)
		}
	}
	return out
}

// SurveyResponse 是用户对一份问卷的一次提交。
type SurveyResponse struct {
	Id int `json:"id" gorm:"primaryKey;autoIncrement"`

	SurveyId int `json:"survey_id" gorm:"uniqueIndex:idx_survey_user;not null"`
	UserId   int `json:"user_id" gorm:"uniqueIndex:idx_survey_user;index;not null"`

	// Answers 答案 JSON：{question_id: string | string[]}
	Answers string `json:"answers" gorm:"type:text"`

	CreatedAt int64 `json:"created_at" gorm:"bigint;not null;default:0"`
	UpdatedAt int64 `json:"updated_at" gorm:"bigint;not null;default:0"`
}

func (r *SurveyResponse) BeforeCreate(tx *gorm.DB) error {
	_ = tx
	now := common.GetTimestamp()
	if r.CreatedAt == 0 {
		r.CreatedAt = now
	}
	r.UpdatedAt = now
	return nil
}

// NormalizeSurveyStatus 归一化问卷状态。
func NormalizeSurveyStatus(status string) string {
	switch strings.ToLower(strings.TrimSpace(status)) {
	case SurveyStatusActive:
		return SurveyStatusActive
	case SurveyStatusClosed:
		return SurveyStatusClosed
	default:
		return SurveyStatusDraft
	}
}

// NormalizeSurveyQuestionType 归一化题目类型。
func NormalizeSurveyQuestionType(questionType string) string {
	switch strings.ToLower(strings.TrimSpace(questionType)) {
	case SurveyQuestionMulti:
		return SurveyQuestionMulti
	case SurveyQuestionText:
		return SurveyQuestionText
	case SurveyQuestionRating:
		return SurveyQuestionRating
	case SurveyQuestionNPS:
		return SurveyQuestionNPS
	case SurveyQuestionDate:
		return SurveyQuestionDate
	case SurveyQuestionSelect:
		return SurveyQuestionSelect
	case SurveyQuestionLongText:
		return SurveyQuestionLongText
	default:
		return SurveyQuestionSingle
	}
}

// SaveSurvey 新建或更新问卷（含题目）。题目整体替换，保证顺序与内容一致。
func SaveSurvey(survey *Survey) error {
	if survey == nil {
		return errors.New("invalid survey")
	}
	survey.Title = strings.TrimSpace(survey.Title)
	if survey.Title == "" {
		return errors.New("问卷标题不能为空")
	}
	survey.Status = NormalizeSurveyStatus(survey.Status)
	if len(survey.Questions) == 0 {
		return errors.New("问卷至少需要一道题目")
	}
	for _, question := range survey.Questions {
		question.Title = strings.TrimSpace(question.Title)
		if question.Title == "" {
			return errors.New("题目内容不能为空")
		}
		question.Type = NormalizeSurveyQuestionType(question.Type)
		if surveyTypeNeedsOptions(question.Type) && len(question.OptionList()) < 2 {
			return errors.New("选择题至少需要两个选项")
		}
	}

	return DB.Transaction(func(tx *gorm.DB) error {
		if survey.Id > 0 {
			var existing Survey
			if err := tx.Where("id = ?", survey.Id).First(&existing).Error; err != nil {
				return err
			}
			var responseCount int64
			if err := tx.Model(&SurveyResponse{}).Where("survey_id = ?", survey.Id).Count(&responseCount).Error; err != nil {
				return err
			}
			if responseCount > 0 {
				return updateSurveyMetadataAndQuestionsWithResponses(tx, survey)
			}
			result := tx.Model(&Survey{}).Where("id = ?", survey.Id).Updates(map[string]any{
				"title":          survey.Title,
				"description":    survey.Description,
				"status":         survey.Status,
				"allow_multiple": survey.AllowMultiple,
				"updated_at":     common.GetTimestamp(),
			})
			if result.Error != nil {
				return result.Error
			}
			if result.RowsAffected != 1 {
				return gorm.ErrRecordNotFound
			}
			if err := tx.Where("survey_id = ?", survey.Id).Delete(&SurveyQuestion{}).Error; err != nil {
				return err
			}
		} else {
			survey.Id = 0
			if err := tx.Create(survey).Error; err != nil {
				return err
			}
		}
		for index, question := range survey.Questions {
			question.Id = 0
			question.SurveyId = survey.Id
			question.SortOrder = index
			if err := tx.Create(question).Error; err != nil {
				return err
			}
		}
		return nil
	})
}

// updateSurveyMetadataAndQuestionsWithResponses preserves question identifiers
// so existing response keys remain attached to the same question records.
func updateSurveyMetadataAndQuestionsWithResponses(tx *gorm.DB, survey *Survey) error {
	var existingQuestions []*SurveyQuestion
	if err := tx.Where("survey_id = ?", survey.Id).Find(&existingQuestions).Error; err != nil {
		return err
	}
	incoming := make(map[int]*SurveyQuestion, len(survey.Questions))
	for _, question := range survey.Questions {
		if question.Id <= 0 {
			return errors.New("已有回答的问卷不能新增题目；请创建新问卷版本")
		}
		if _, duplicate := incoming[question.Id]; duplicate {
			return errors.New("问卷题目 ID 重复")
		}
		incoming[question.Id] = question
	}
	if len(incoming) != len(existingQuestions) {
		return errors.New("已有回答的问卷不能增删题目；请创建新问卷版本")
	}
	existingByID := make(map[int]*SurveyQuestion, len(existingQuestions))
	for _, question := range existingQuestions {
		existingByID[question.Id] = question
		if _, ok := incoming[question.Id]; !ok {
			return errors.New("已有回答的问卷不能替换题目；请创建新问卷版本")
		}
	}
	for id, question := range incoming {
		old := existingByID[id]
		if old.Title != question.Title || old.Type != question.Type || old.Options != question.Options {
			return errors.New("已有回答的问卷不能修改题目内容或选项；请创建新问卷版本")
		}
	}

	result := tx.Model(&Survey{}).Where("id = ?", survey.Id).Updates(map[string]any{
		"title":          survey.Title,
		"description":    survey.Description,
		"status":         survey.Status,
		"allow_multiple": survey.AllowMultiple,
		"updated_at":     common.GetTimestamp(),
	})
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected != 1 {
		return gorm.ErrRecordNotFound
	}
	for index, question := range survey.Questions {
		result := tx.Model(&SurveyQuestion{}).
			Where("id = ? AND survey_id = ?", question.Id, survey.Id).
			Updates(map[string]any{
				"required":   question.Required,
				"sort_order": index,
			})
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected != 1 {
			return gorm.ErrRecordNotFound
		}
	}
	return nil
}

// ListSurveys 列出问卷。includeDraft 为 false 时只返回非草稿（用户视角）。
func ListSurveys(includeDraft bool) ([]*Survey, error) {
	tx := DB.Model(&Survey{})
	if !includeDraft {
		tx = tx.Where("status <> ?", SurveyStatusDraft)
	}
	var list []*Survey
	err := tx.Order("updated_at desc").Find(&list).Error
	return list, err
}

// GetSurveyWithQuestions 读取问卷与题目。
func GetSurveyWithQuestions(id int) (*Survey, error) {
	if id <= 0 {
		return nil, errors.New("invalid survey id")
	}
	var survey Survey
	if err := DB.Where("id = ?", id).First(&survey).Error; err != nil {
		return nil, err
	}
	var questions []*SurveyQuestion
	if err := DB.Where("survey_id = ?", id).Order("sort_order asc, id asc").Find(&questions).Error; err != nil {
		return nil, err
	}
	survey.Questions = questions
	return &survey, nil
}

// DeleteSurvey 删除问卷及其题目与回答。
func DeleteSurvey(id int) error {
	if id <= 0 {
		return errors.New("invalid survey id")
	}
	return DB.Transaction(func(tx *gorm.DB) error {
		if err := tx.Where("survey_id = ?", id).Delete(&SurveyQuestion{}).Error; err != nil {
			return err
		}
		if err := tx.Where("survey_id = ?", id).Delete(&SurveyResponse{}).Error; err != nil {
			return err
		}
		return tx.Where("id = ?", id).Delete(&Survey{}).Error
	})
}

// GetSurveyResponse 读取某用户对某问卷的回答。
func GetSurveyResponse(surveyId int, userId int) (*SurveyResponse, error) {
	if surveyId <= 0 || userId <= 0 {
		return nil, errors.New("invalid survey id or user id")
	}
	var response SurveyResponse
	if err := DB.Where("survey_id = ? AND user_id = ?", surveyId, userId).First(&response).Error; err != nil {
		return nil, err
	}
	return &response, nil
}

// SubmitSurveyResponse 提交（或按 allow_multiple 覆盖）回答。
func SubmitSurveyResponse(survey *Survey, userId int, answers string) error {
	if survey == nil || userId <= 0 {
		return errors.New("invalid survey or user")
	}
	if survey.Status != SurveyStatusActive {
		return errors.New("问卷当前不接受提交")
	}
	existing, err := GetSurveyResponse(survey.Id, userId)
	if err == nil {
		if !survey.AllowMultiple {
			return errors.New("你已经提交过这份问卷")
		}
		return DB.Model(&SurveyResponse{}).Where("id = ?", existing.Id).Updates(map[string]any{
			"answers":    answers,
			"updated_at": common.GetTimestamp(),
		}).Error
	}
	return DB.Create(&SurveyResponse{
		SurveyId: survey.Id,
		UserId:   userId,
		Answers:  answers,
	}).Error
}

// CountSurveyResponses 统计问卷提交数。
func CountSurveyResponses(surveyId int) int64 {
	var count int64
	if surveyId <= 0 {
		return 0
	}
	DB.Model(&SurveyResponse{}).Where("survey_id = ?", surveyId).Count(&count)
	return count
}

// ListSurveyResponses 列出问卷的全部回答（管理员查看）。
func ListSurveyResponses(surveyId int) ([]*SurveyResponse, error) {
	if surveyId <= 0 {
		return nil, errors.New("invalid survey id")
	}
	var list []*SurveyResponse
	err := DB.Where("survey_id = ?", surveyId).Order("created_at desc").Find(&list).Error
	return list, err
}
