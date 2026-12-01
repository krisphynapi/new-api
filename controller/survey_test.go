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
	"fmt"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func setupSurveyControllerTest(t *testing.T) {
	t.Helper()
	gin.SetMode(gin.TestMode)
	previousDB := model.DB
	database, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	require.NoError(t, database.AutoMigrate(&model.Survey{}, &model.SurveyQuestion{}, &model.SurveyResponse{}))
	model.DB = database
	previousType := common.MainDatabaseType()
	common.SetMainDatabaseType(common.DatabaseTypeSQLite)
	t.Cleanup(func() {
		model.DB = previousDB
		common.SetMainDatabaseType(previousType)
	})
}

func submitSurveyAnswers(t *testing.T, surveyID, userID int, body string) string {
	t.Helper()
	recorder := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(recorder)
	c.Request = httptest.NewRequest("POST", "/api/survey/"+strconv.Itoa(surveyID)+"/submit", strings.NewReader(body))
	c.Request.Header.Set("Content-Type", "application/json")
	c.Params = gin.Params{{Key: "id", Value: strconv.Itoa(surveyID)}}
	c.Set("id", userID)
	SubmitSurvey(c)
	return recorder.Body.String()
}

func TestSubmitSurveyValidatesRequiredQuestions(t *testing.T) {
	setupSurveyControllerTest(t)
	survey := &model.Survey{
		Title:  "必填校验",
		Status: model.SurveyStatusActive,
		Questions: []*model.SurveyQuestion{
			{Title: "必填单选", Type: model.SurveyQuestionSingle, Options: "[\"A\",\"B\"]", Required: true},
			{Title: "选填多选", Type: model.SurveyQuestionMulti, Options: "[\"X\",\"Y\"]"},
		},
	}
	require.NoError(t, model.SaveSurvey(survey))
	requiredID, optionalID := survey.Questions[0].Id, survey.Questions[1].Id

	assert.Contains(t, submitSurveyAnswers(t, survey.Id, 3001, `{"answers":{}}`), "至少回答一道题目")
	assert.Contains(t, submitSurveyAnswers(t, survey.Id, 3001, fmt.Sprintf(`{"answers":{"%d":["X"]}}`, optionalID)), "必填")
	assert.Contains(t, submitSurveyAnswers(t, survey.Id, 3001, fmt.Sprintf(`{"answers":{"%d":"  "}}`, requiredID)), "必填")
	assert.Contains(t, submitSurveyAnswers(t, survey.Id, 3001, fmt.Sprintf(`{"answers":{"%d":"A"}}`, requiredID)), `"success":true`)
	response, err := model.GetSurveyResponse(survey.Id, 3001)
	require.NoError(t, err)
	assert.Contains(t, response.Answers, `"A"`)
}

func TestSubmitSurveyRejectsUnknownQuestionsAndInvalidAnswers(t *testing.T) {
	setupSurveyControllerTest(t)
	survey := &model.Survey{
		Title:  "严格答案校验",
		Status: model.SurveyStatusActive,
		Questions: []*model.SurveyQuestion{
			{Title: "单选", Type: model.SurveyQuestionSingle, Options: "[\"A\",\"B\"]"},
			{Title: "多选", Type: model.SurveyQuestionMulti, Options: "[\"X\",\"Y\"]"},
			{Title: "文本", Type: model.SurveyQuestionText},
		},
	}
	require.NoError(t, model.SaveSurvey(survey))
	ids := survey.Questions
	cases := []struct{ name, body, want string }{
		{"拒绝未知题目", `{"answers":{"99999":"A"}}`, "不属于此问卷"},
		{"单选拒绝数组", fmt.Sprintf(`{"answers":{"%d":["A"]}}`, ids[0].Id), "单选题答案必须是字符串"},
		{"单选拒绝不存在选项", fmt.Sprintf(`{"answers":{"%d":"Z"}}`, ids[0].Id), "不在选项中"},
		{"多选拒绝标量", fmt.Sprintf(`{"answers":{"%d":"X"}}`, ids[1].Id), "多选题答案必须是数组"},
		{"多选拒绝不存在选项", fmt.Sprintf(`{"answers":{"%d":["X","Z"]}}`, ids[1].Id), "无效选项"},
		{"文本拒绝对象", fmt.Sprintf(`{"answers":{"%d":{"value":"x"}}}`, ids[2].Id), "填空题答案必须是字符串"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			assert.Contains(t, submitSurveyAnswers(t, survey.Id, 5001, tc.body), tc.want)
			assert.Zero(t, model.CountSurveyResponses(survey.Id))
		})
	}
}

func TestAdminSaveSurveyBindsPutPathID(t *testing.T) {
	setupSurveyControllerTest(t)
	newSurvey := func(title string) *model.Survey {
		return &model.Survey{Title: title, Status: model.SurveyStatusActive, Questions: []*model.SurveyQuestion{{Title: "题目", Type: model.SurveyQuestionSingle, Options: "[\"A\",\"B\"]"}}}
	}
	first, second := newSurvey("第一份"), newSurvey("第二份")
	require.NoError(t, model.SaveSurvey(first))
	require.NoError(t, model.SaveSurvey(second))
	request := func(pathID, bodyID int) *httptest.ResponseRecorder {
		recorder := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(recorder)
		payload := fmt.Sprintf(`{"id":%d,"title":"被篡改","status":"active","questions":[{"title":"题目","type":"single","options":["A","B"]}]}`, bodyID)
		c.Request = httptest.NewRequest("PUT", "/api/survey/admin/surveys/"+strconv.Itoa(pathID), strings.NewReader(payload))
		c.Request.Header.Set("Content-Type", "application/json")
		c.Params = gin.Params{{Key: "id", Value: strconv.Itoa(pathID)}}
		c.Set("id", 1)
		AdminSaveSurvey(c)
		return recorder
	}
	assert.Contains(t, request(first.Id, second.Id).Body.String(), "ID 不匹配")
	var unchanged model.Survey
	require.NoError(t, model.DB.First(&unchanged, second.Id).Error)
	assert.Equal(t, "第二份", unchanged.Title)
	assert.NotContains(t, request(9999, 9999).Body.String(), `"success":true`)
}

func TestSaveSurveyPreservesQuestionIDsAfterResponses(t *testing.T) {
	setupSurveyControllerTest(t)
	survey := &model.Survey{Title: "已发布问卷", Status: model.SurveyStatusActive, Questions: []*model.SurveyQuestion{{Title: "原题", Type: model.SurveyQuestionSingle, Options: "[\"A\",\"B\"]"}}}
	require.NoError(t, model.SaveSurvey(survey))
	questionID := survey.Questions[0].Id
	answers := fmt.Sprintf(`{"%d":"A"}`, questionID)
	require.NoError(t, model.SubmitSurveyResponse(survey, 6001, answers))
	survey.Title = "新标题"
	survey.Questions[0].Id = questionID
	require.NoError(t, model.SaveSurvey(survey))
	loaded, err := model.GetSurveyWithQuestions(survey.Id)
	require.NoError(t, err)
	require.Len(t, loaded.Questions, 1)
	assert.Equal(t, questionID, loaded.Questions[0].Id)
	response, err := model.GetSurveyResponse(survey.Id, 6001)
	require.NoError(t, err)
	var storedAnswers map[string]any
	require.NoError(t, common.UnmarshalJsonStr(response.Answers, &storedAnswers))
	assert.Equal(t, "A", storedAnswers[strconv.Itoa(questionID)])
	survey.Questions[0].Title = "被改写的题目"
	assert.Error(t, model.SaveSurvey(survey))
}

func TestGetSurveyDetailHidesDraftFromUsers(t *testing.T) {
	setupSurveyControllerTest(t)
	draft := &model.Survey{Title: "草稿", Status: model.SurveyStatusDraft, Questions: []*model.SurveyQuestion{{Title: "题目", Type: model.SurveyQuestionSingle, Options: "[\"A\",\"B\"]"}}}
	require.NoError(t, model.SaveSurvey(draft))
	recorder := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(recorder)
	c.Request = httptest.NewRequest("GET", "/api/survey/"+strconv.Itoa(draft.Id), nil)
	c.Params = gin.Params{{Key: "id", Value: strconv.Itoa(draft.Id)}}
	c.Set("id", 4001)
	GetSurveyDetail(c)
	assert.Contains(t, recorder.Body.String(), "问卷不存在")
}
