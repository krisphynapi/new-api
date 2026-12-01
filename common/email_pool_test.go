package common

import (
	"errors"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// spec 294：发信账号池——失败自动轮换到下一个，全部失败才报错；成功后游标前移（轮流）。
func TestSendEmailWithPoolFallback(t *testing.T) {
	prevHook := SendEmailPoolHook
	t.Cleanup(func() { SendEmailPoolHook = prevHook })
	emailPoolRotate = 0

	pool := []EmailAccountOption{
		{Label: "a", Account: "a@x.com"},
		{Label: "b", Account: "b@x.com"},
		{Label: "c", Account: "c@x.com"},
	}

	// 第一个账号失败，第二个成功 → 整体成功，且只尝试到 b
	var attempts []string
	SendEmailPoolHook = func(acc EmailAccountOption, _, _, _ string) error {
		attempts = append(attempts, acc.Label)
		if acc.Label == "a" {
			return errors.New("550 用户无权登陆")
		}
		return nil
	}
	handled, err := SendEmailWithPool(pool, "s", "r@x.com", "c")
	require.True(t, handled)
	require.NoError(t, err)
	assert.Equal(t, []string{"a", "b"}, attempts)

	// 成功后游标前移：下一封从 b 开始尝试
	attempts = nil
	SendEmailPoolHook = func(acc EmailAccountOption, _, _, _ string) error {
		attempts = append(attempts, acc.Label)
		return nil
	}
	_, err = SendEmailWithPool(pool, "s", "r@x.com", "c")
	require.NoError(t, err)
	assert.Equal(t, "b", attempts[0])
}

func TestSendEmailWithPoolAllFail(t *testing.T) {
	prevHook := SendEmailPoolHook
	t.Cleanup(func() { SendEmailPoolHook = prevHook })
	emailPoolRotate = 0

	pool := []EmailAccountOption{{Label: "a"}, {Label: "b"}}
	SendEmailPoolHook = func(EmailAccountOption, string, string, string) error {
		return errors.New("boom")
	}
	handled, err := SendEmailWithPool(pool, "s", "r@x.com", "c")
	require.True(t, handled)
	require.Error(t, err)
	assert.Contains(t, err.Error(), "所有发信账号均发送失败")

	// 空池返回 handled=false，交给单账号逻辑
	handled, err = SendEmailWithPool(nil, "s", "r@x.com", "c")
	assert.False(t, handled)
	assert.NoError(t, err)
}

// 解析：空值/[] 返回 nil。
func TestGetEmailAccountPoolParse(t *testing.T) {
	if OptionMap == nil {
		OptionMap = map[string]string{}
	}
	prev := OptionMap["EmailAccountPool"]
	t.Cleanup(func() { OptionMap["EmailAccountPool"] = prev })

	OptionMap["EmailAccountPool"] = ""
	assert.Nil(t, GetEmailAccountPool())

	OptionMap["EmailAccountPool"] = "[]"
	assert.Nil(t, GetEmailAccountPool())

	OptionMap["EmailAccountPool"] = `[{"label":"a","provider":"smtp","account":"a@x.com","token":"tk"}]`
	pool := GetEmailAccountPool()
	require.Len(t, pool, 1)
	assert.Equal(t, "a@x.com", pool[0].Account)
	assert.Equal(t, "tk", pool[0].Token)
}
