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
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func setupSurveyTest(t *testing.T) {
	t.Helper()
	previousDB := DB
	database, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	require.NoError(t, database.AutoMigrate(&Survey{}, &SurveyQuestion{}, &SurveyResponse{}))
	DB = database
	previousType := common.MainDatabaseType()
	common.SetMainDatabaseType(common.DatabaseTypeSQLite)
	t.Cleanup(func() {
		DB = previousDB
		common.SetMainDatabaseType(previousType)
	})
}

func newSurveyFixture() *Survey {
	return &Survey{
		Title:       "使用体验调查",
		Description: "请告诉我们你的看法",
		Status:      SurveyStatusActive,
		Questions: []*SurveyQuestion{
			{Title: "你从哪里了解到我们？", Type: SurveyQuestionSingle, Options: `["朋友","搜索引擎"]`},
			{Title: "还想要哪些功能？", Type: SurveyQuestionText},
		},
	}
}

func TestSaveSurveyValidatesInput(t *testing.T) {
	setupSurveyTest(t)

	t.Run("标题为空被拒绝", func(t *testing.T) {
		survey := newSurveyFixture()
		survey.Title = "   "
		require.Error(t, SaveSurvey(survey))
	})

	t.Run("没有题目被拒绝", func(t *testing.T) {
		survey := newSurveyFixture()
		survey.Questions = nil
		require.Error(t, SaveSurvey(survey))
	})

	t.Run("选择题少于两个选项被拒绝", func(t *testing.T) {
		survey := newSurveyFixture()
		survey.Questions = []*SurveyQuestion{
			{Title: "单选题", Type: SurveyQuestionSingle, Options: `["只有一个"]`},
		}
		require.Error(t, SaveSurvey(survey))
	})

	t.Run("填空题可以没有选项", func(t *testing.T) {
		survey := newSurveyFixture()
		survey.Questions = []*SurveyQuestion{
			{Title: "意见", Type: SurveyQuestionText},
		}
		require.NoError(t, SaveSurvey(survey))
		assert.Positive(t, survey.Id)
	})
}

func TestSaveSurveyReplacesQuestions(t *testing.T) {
	setupSurveyTest(t)

	survey := newSurveyFixture()
	require.NoError(t, SaveSurvey(survey))
	originalID := survey.Id

	// 改题目并删掉一道，保存后题目整体替换
	survey.Questions = []*SurveyQuestion{
		{Title: "只剩这一题", Type: SurveyQuestionSingle, Options: `["A","B"]`},
	}
	require.NoError(t, SaveSurvey(survey))
	assert.Equal(t, originalID, survey.Id)

	loaded, err := GetSurveyWithQuestions(originalID)
	require.NoError(t, err)
	require.Len(t, loaded.Questions, 1)
	assert.Equal(t, "只剩这一题", loaded.Questions[0].Title)
	assert.Equal(t, 0, loaded.Questions[0].SortOrder)
}

func TestListSurveysHidesDraftFromUsers(t *testing.T) {
	setupSurveyTest(t)

	draft := newSurveyFixture()
	draft.Title = "草稿问卷"
	draft.Status = SurveyStatusDraft
	require.NoError(t, SaveSurvey(draft))

	active := newSurveyFixture()
	require.NoError(t, SaveSurvey(active))

	userVisible, err := ListSurveys(false)
	require.NoError(t, err)
	require.Len(t, userVisible, 1)
	assert.Equal(t, active.Id, userVisible[0].Id)

	all, err := ListSurveys(true)
	require.NoError(t, err)
	assert.Len(t, all, 2)
}

func TestSubmitSurveyResponseEnforcesStatusAndDuplicates(t *testing.T) {
	setupSurveyTest(t)

	survey := newSurveyFixture()
	require.NoError(t, SaveSurvey(survey))
	userID := 1001

	// 草稿问卷不接受提交
	draft := newSurveyFixture()
	draft.Title = "草稿"
	draft.Status = SurveyStatusDraft
	require.NoError(t, SaveSurvey(draft))
	require.Error(t, SubmitSurveyResponse(draft, userID, `{"1":"朋友"}`))

	// 已结束问卷不接受提交
	closed := newSurveyFixture()
	closed.Title = "已结束"
	closed.Status = SurveyStatusClosed
	require.NoError(t, SaveSurvey(closed))
	require.Error(t, SubmitSurveyResponse(closed, userID, `{"1":"朋友"}`))

	// 进行中问卷首次提交成功
	require.NoError(t, SubmitSurveyResponse(survey, userID, `{"1":"朋友"}`))
	response, err := GetSurveyResponse(survey.Id, userID)
	require.NoError(t, err)
	assert.Equal(t, `{"1":"朋友"}`, response.Answers)
	assert.Equal(t, int64(1), CountSurveyResponses(survey.Id))

	// 不允许多次提交时，重复提交被拒绝
	require.Error(t, SubmitSurveyResponse(survey, userID, `{"1":"搜索引擎"}`))
	response, err = GetSurveyResponse(survey.Id, userID)
	require.NoError(t, err)
	assert.Equal(t, `{"1":"朋友"}`, response.Answers)

	// 允许多次提交时，重复提交覆盖原答案
	survey.AllowMultiple = true
	require.NoError(t, SaveSurvey(survey))
	require.NoError(t, SubmitSurveyResponse(survey, userID, `{"1":"搜索引擎"}`))
	response, err = GetSurveyResponse(survey.Id, userID)
	require.NoError(t, err)
	assert.Equal(t, `{"1":"搜索引擎"}`, response.Answers)
	assert.Equal(t, int64(1), CountSurveyResponses(survey.Id))
}

func TestDeleteSurveyRemovesQuestionsAndResponses(t *testing.T) {
	setupSurveyTest(t)

	survey := newSurveyFixture()
	require.NoError(t, SaveSurvey(survey))
	require.NoError(t, SubmitSurveyResponse(survey, 2002, `{"1":"朋友"}`))

	require.NoError(t, DeleteSurvey(survey.Id))

	_, err := GetSurveyWithQuestions(survey.Id)
	require.Error(t, err)

	var questions int64
	DB.Model(&SurveyQuestion{}).Where("survey_id = ?", survey.Id).Count(&questions)
	assert.Zero(t, questions)

	var responses int64
	DB.Model(&SurveyResponse{}).Where("survey_id = ?", survey.Id).Count(&responses)
	assert.Zero(t, responses)
}
