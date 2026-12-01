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
package controller

import (
	"errors"
	"net/http"
	"strconv"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"

	"github.com/gin-gonic/gin"
)

// 问卷调查（spec 251）
//
// 管理员可以创建/编辑/删除问卷并查看统计与回答；
// 普通用户只能看到进行中/已结束的问卷并提交一次（管理员可配是否允许修改）。

type surveyPayload struct {
	Id            int                     `json:"id"`
	Title         string                  `json:"title"`
	Description   string                  `json:"description"`
	Status        string                  `json:"status"`
	AllowMultiple bool                    `json:"allow_multiple"`
	Questions     []surveyQuestionPayload `json:"questions"`
}

type surveyQuestionPayload struct {
	Id       int      `json:"id"`
	Title    string   `json:"title"`
	Type     string   `json:"type"`
	Options  []string `json:"options"`
	Required bool     `json:"required"`
}

func (p surveyPayload) toModel(userId int) (*model.Survey, error) {
	survey := &model.Survey{
		Id:            p.Id,
		Title:         p.Title,
		Description:   p.Description,
		Status:        p.Status,
		AllowMultiple: p.AllowMultiple,
		CreatedBy:     userId,
	}
	for _, question := range p.Questions {
		encoded := ""
		if len(question.Options) > 0 {
			if raw, err := common.Marshal(question.Options); err == nil {
				encoded = string(raw)
			}
		}
		survey.Questions = append(survey.Questions, &model.SurveyQuestion{
			Id:       question.Id,
			Title:    question.Title,
			Type:     question.Type,
			Options:  encoded,
			Required: question.Required,
		})
	}
	return survey, nil
}

// AdminListSurveys 列出全部问卷（含草稿与提交数）。
func AdminListSurveys(c *gin.Context) {
	surveys, err := model.ListSurveys(true)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	type item struct {
		*model.Survey
		ResponseCount int64 `json:"response_count"`
	}
	result := make([]item, 0, len(surveys))
	for _, survey := range surveys {
		result = append(result, item{
			Survey:        survey,
			ResponseCount: model.CountSurveyResponses(survey.Id),
		})
	}
	common.ApiSuccess(c, result)
}

// AdminGetSurvey 读取问卷详情（含题目）。
func AdminGetSurvey(c *gin.Context) {
	id, _ := strconv.Atoi(c.Param("id"))
	survey, err := model.GetSurveyWithQuestions(id)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, survey)
}

// AdminSaveSurvey 新建或更新问卷。
func AdminSaveSurvey(c *gin.Context) {
	userId := c.GetInt("id")
	var payload surveyPayload
	if err := c.ShouldBindJSON(&payload); err != nil {
		common.ApiErrorMsg(c, "参数错误")
		return
	}
	pathID := 0
	if c.Request.Method == http.MethodPut {
		pathID, _ = strconv.Atoi(c.Param("id"))
		if pathID <= 0 || (payload.Id != 0 && payload.Id != pathID) {
			common.ApiErrorMsg(c, "问卷 ID 不匹配")
			return
		}
		payload.Id = pathID
	} else if payload.Id != 0 {
		common.ApiErrorMsg(c, "新建问卷不能指定 ID")
		return
	}
	survey, err := payload.toModel(userId)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if err := model.SaveSurvey(survey); err != nil {
		common.ApiErrorMsg(c, err.Error())
		return
	}
	common.ApiSuccess(c, survey)
}

// AdminDeleteSurvey 删除问卷。
func AdminDeleteSurvey(c *gin.Context) {
	id, _ := strconv.Atoi(c.Param("id"))
	if err := model.DeleteSurvey(id); err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, nil)
}

// AdminListSurveyResponses 查看某问卷的全部回答。
func AdminListSurveyResponses(c *gin.Context) {
	id, _ := strconv.Atoi(c.Param("id"))
	responses, err := model.ListSurveyResponses(id)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	type item struct {
		*model.SurveyResponse
		Username    string `json:"username"`
		DisplayName string `json:"display_name"`
	}
	result := make([]item, 0, len(responses))
	for _, response := range responses {
		entry := item{SurveyResponse: response}
		if response.UserId > 0 {
			if user, userErr := model.GetUserById(response.UserId, false); userErr == nil && user != nil {
				entry.Username = user.Username
				entry.DisplayName = user.DisplayName
			}
		}
		result = append(result, entry)
	}
	common.ApiSuccess(c, result)
}

// GetActiveSurveys 用户视角：列出非草稿问卷，附带「我是否已提交」。
func GetActiveSurveys(c *gin.Context) {
	userId := c.GetInt("id")
	surveys, err := model.ListSurveys(false)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	type item struct {
		*model.Survey
		Submitted bool `json:"submitted"`
	}
	result := make([]item, 0, len(surveys))
	for _, survey := range surveys {
		submitted := false
		if _, responseErr := model.GetSurveyResponse(survey.Id, userId); responseErr == nil {
			submitted = true
		}
		result = append(result, item{Survey: survey, Submitted: submitted})
	}
	common.ApiSuccess(c, result)
}

// GetSurveyDetail 用户视角：读取问卷与我的回答。
func GetSurveyDetail(c *gin.Context) {
	userId := c.GetInt("id")
	id, _ := strconv.Atoi(c.Param("id"))
	survey, err := model.GetSurveyWithQuestions(id)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if survey.Status == model.SurveyStatusDraft {
		// 草稿对普通用户不可见；管理员沿用管理接口查看。
		common.ApiErrorMsg(c, "问卷不存在")
		return
	}
	var myAnswers string
	if response, responseErr := model.GetSurveyResponse(id, userId); responseErr == nil {
		myAnswers = response.Answers
	}
	common.ApiSuccess(c, gin.H{
		"survey":     survey,
		"submitted":  myAnswers != "",
		"my_answers": myAnswers,
	})
}

type surveySubmitPayload struct {
	// Answers 形如 { "1": "选项A" } 或 { "2": ["A","B"] }
	Answers map[string]any `json:"answers"`
}

// SubmitSurvey 提交问卷回答。
func SubmitSurvey(c *gin.Context) {
	userId := c.GetInt("id")
	id, _ := strconv.Atoi(c.Param("id"))
	var payload surveySubmitPayload
	if err := c.ShouldBindJSON(&payload); err != nil {
		common.ApiErrorMsg(c, "参数错误")
		return
	}
	survey, err := model.GetSurveyWithQuestions(id)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if len(payload.Answers) == 0 {
		common.ApiErrorMsg(c, "请至少回答一道题目")
		return
	}
	questionsByID := make(map[string]*model.SurveyQuestion, len(survey.Questions))
	for _, question := range survey.Questions {
		questionsByID[strconv.Itoa(question.Id)] = question
	}
	for questionID := range payload.Answers {
		if _, exists := questionsByID[questionID]; !exists {
			common.ApiErrorMsg(c, "答案包含不属于此问卷的题目")
			return
		}
	}
	for _, question := range survey.Questions {
		if !question.Required {
			continue
		}
		raw, ok := payload.Answers[strconv.Itoa(question.Id)]
		if !ok || isEmptyAnswer(raw) {
			common.ApiErrorMsg(c, "第「"+question.Title+"」题为必填")
			return
		}
	}
	for questionID, raw := range payload.Answers {
		question := questionsByID[questionID]
		if err := validateSurveyAnswer(question, raw); err != nil {
			common.ApiErrorMsg(c, err.Error())
			return
		}
	}
	encoded, err := common.Marshal(payload.Answers)
	if err != nil {
		common.ApiErrorMsg(c, "答案格式错误")
		return
	}
	if err := model.SubmitSurveyResponse(survey, userId, string(encoded)); err != nil {
		common.ApiErrorMsg(c, err.Error())
		return
	}
	common.ApiSuccess(c, nil)
}

func validateSurveyAnswer(question *model.SurveyQuestion, raw any) error {
	if question == nil {
		return errors.New("问卷题目不存在")
	}
	options := make(map[string]struct{})
	for _, option := range question.OptionList() {
		options[option] = struct{}{}
	}
	switch question.Type {
	case model.SurveyQuestionSingle:
		value, ok := raw.(string)
		if !ok {
			return errors.New("单选题答案必须是字符串")
		}
		if _, ok := options[strings.TrimSpace(value)]; !ok {
			return errors.New("单选题答案不在选项中")
		}
	case model.SurveyQuestionMulti:
		values, ok := raw.([]any)
		if !ok {
			return errors.New("多选题答案必须是数组")
		}
		seen := make(map[string]struct{}, len(values))
		for _, item := range values {
			value, ok := item.(string)
			if !ok {
				return errors.New("多选题选项必须是字符串")
			}
			value = strings.TrimSpace(value)
			if _, ok := options[value]; !ok {
				return errors.New("多选题答案包含无效选项")
			}
			if _, duplicate := seen[value]; duplicate {
				return errors.New("多选题答案不能包含重复选项")
			}
			seen[value] = struct{}{}
		}
	case model.SurveyQuestionText:
		value, ok := raw.(string)
		if !ok {
			return errors.New("填空题答案必须是字符串")
		}
		if len(value) > 10000 {
			return errors.New("填空题答案过长")
		}
	case model.SurveyQuestionLongText:
		value, ok := raw.(string)
		if !ok {
			return errors.New("简答题答案必须是字符串")
		}
		if len(value) > 10000 {
			return errors.New("简答题答案过长")
		}
	case model.SurveyQuestionRating:
		value, ok := raw.(string)
		if !ok {
			return errors.New("评分答案必须是字符串")
		}
		if _, err := strconv.Atoi(strings.TrimSpace(value)); err != nil {
			return errors.New("评分答案无效")
		}
	case model.SurveyQuestionNPS:
		value, ok := raw.(string)
		if !ok {
			return errors.New("NPS 答案必须是字符串")
		}
		if _, err := strconv.Atoi(strings.TrimSpace(value)); err != nil {
			return errors.New("NPS 答案无效")
		}
	case model.SurveyQuestionDate:
		value, ok := raw.(string)
		if !ok {
			return errors.New("日期答案必须是字符串")
		}
		if strings.TrimSpace(value) == "" {
			return errors.New("日期答案不能为空")
		}
	case model.SurveyQuestionSelect:
		value, ok := raw.(string)
		if !ok {
			return errors.New("下拉题答案必须是字符串")
		}
		if _, ok := options[strings.TrimSpace(value)]; !ok {
			return errors.New("下拉题答案不在选项中")
		}
	default:
		return errors.New("问卷题型无效")
	}
	return nil
}

// isEmptyAnswer 判断一个答案是否为空（空串、空数组、nil）。
func isEmptyAnswer(raw any) bool {
	switch value := raw.(type) {
	case nil:
		return true
	case string:
		return strings.TrimSpace(value) == ""
	case []any:
		return len(value) == 0
	case []string:
		return len(value) == 0
	default:
		return false
	}
}
