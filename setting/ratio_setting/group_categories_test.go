package ratio_setting

import (
	"testing"

	"github.com/stretchr/testify/require"
)

func TestParseGroupCategoriesJSON(t *testing.T) {
	defaults, err := ParseGroupCategoriesJSON("")
	require.NoError(t, err)
	require.NotEmpty(t, defaults.Categories)
	require.Empty(t, defaults.Assignments)
	require.Equal(t, "openai", defaults.Categories[0].ID)

	parsed, err := ParseGroupCategoriesJSON(`{
		"categories": [
			{"id": "openai", "name": " OpenAI ", "icon": " OpenAI "},
			{"id": "cn-mixed", "name": "混合国模"}
		],
		"assignments": {"gpt-main": "openai", "blank": " "}
	}`)
	require.NoError(t, err)
	require.Equal(t, []GroupCategory{
		{ID: "openai", Name: "OpenAI", Icon: "OpenAI"},
		{ID: "cn-mixed", Name: "混合国模"},
	}, parsed.Categories)
	require.Equal(t, map[string]string{"gpt-main": "openai"}, parsed.Assignments)

	for name, raw := range map[string]string{
		"empty id":         `{"categories":[{"id":"","name":"A"}],"assignments":{}}`,
		"invalid id":       `{"categories":[{"id":"Open AI","name":"A"}],"assignments":{}}`,
		"duplicate id":     `{"categories":[{"id":"a","name":"A"},{"id":"a","name":"B"}],"assignments":{}}`,
		"duplicate name":   `{"categories":[{"id":"a","name":"OpenAI"},{"id":"b","name":"openai"}],"assignments":{}}`,
		"empty name":       `{"categories":[{"id":"a","name":" "}],"assignments":{}}`,
		"unknown category": `{"categories":[{"id":"a","name":"A"}],"assignments":{"g":"missing"}}`,
		"invalid json":     `{"categories":`,
	} {
		t.Run(name, func(t *testing.T) {
			require.Error(t, CheckGroupCategoriesJSON(raw))
		})
	}
}

func TestGetGroupCategoriesCopyReturnsDefault(t *testing.T) {
	previous := groupRatioSetting.GroupCategories
	t.Cleanup(func() { groupRatioSetting.GroupCategories = previous })
	groupRatioSetting.GroupCategories = ""
	copy := GetGroupCategoriesCopy()
	require.NotEmpty(t, copy.Categories)
	copy.Categories[0].Name = "Mutated"
	require.NotEqual(t, "Mutated", GetGroupCategoriesCopy().Categories[0].Name)
}
