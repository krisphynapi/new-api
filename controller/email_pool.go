package controller

import (
	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"

	"github.com/gin-gonic/gin"
)

// spec 294：发信账号池的读写接口。
//
// 账号里含 token / resend_key 等敏感信息，因此不放进通用 /api/option 列表，
// 单独提供接口：GET 返回打码后的账号列表（token 置空 + has_* 标记），
// PUT 保存时若某账号 token 为空但之前已有，则沿用旧 token（避免前端看不到明文后清空）。

type emailPoolAccountDTO struct {
	Label      string `json:"label"`
	Provider   string `json:"provider"`
	Server     string `json:"server"`
	Port       int    `json:"port"`
	Account    string `json:"account"`
	From       string `json:"from"`
	SSL        bool   `json:"ssl"`
	StartTLS   bool   `json:"start_tls"`
	SkipVerify bool   `json:"skip_verify"`
	ForceLogin bool   `json:"force_login"`
	ResendFrom string `json:"resend_from"`
	// 敏感字段：GET 时不回明文，仅返回是否已配置
	Token      string `json:"token"`
	ResendKey  string `json:"resend_key"`
	HasToken   bool   `json:"has_token"`
	HasResend  bool   `json:"has_resend_key"`
}

// GetEmailAccountPool 返回发信账号池（敏感字段打码）。
func GetEmailAccountPool(c *gin.Context) {
	pool := common.GetEmailAccountPool()
	out := make([]emailPoolAccountDTO, 0, len(pool))
	for _, a := range pool {
		out = append(out, emailPoolAccountDTO{
			Label:      a.Label,
			Provider:   a.Provider,
			Server:     a.Server,
			Port:       a.Port,
			Account:    a.Account,
			From:       a.From,
			SSL:        a.SSL,
			StartTLS:   a.StartTLS,
			SkipVerify: a.SkipVerify,
			ForceLogin: a.ForceLogin,
			ResendFrom: a.ResendFrom,
			HasToken:   a.Token != "",
			HasResend:  a.ResendKey != "",
		})
	}
	common.ApiSuccess(c, gin.H{"accounts": out})
}

type updateEmailPoolRequest struct {
	Accounts []emailPoolAccountDTO `json:"accounts"`
}

// UpdateEmailAccountPool 保存发信账号池（敏感字段留空则沿用旧值）。
func UpdateEmailAccountPool(c *gin.Context) {
	var req updateEmailPoolRequest
	if err := common.DecodeJson(c.Request.Body, &req); err != nil {
		common.ApiErrorMsg(c, "无效的参数")
		return
	}
	old := common.GetEmailAccountPool()
	// 以 index 对齐沿用旧 token；账号数量可能变化，越界则忽略。
	next := make([]common.EmailAccountOption, 0, len(req.Accounts))
	for i, a := range req.Accounts {
		acc := common.EmailAccountOption{
			Label:      a.Label,
			Provider:   a.Provider,
			Server:     a.Server,
			Port:       a.Port,
			Account:    a.Account,
			From:       a.From,
			SSL:        a.SSL,
			StartTLS:   a.StartTLS,
			SkipVerify: a.SkipVerify,
			ForceLogin: a.ForceLogin,
			ResendFrom: a.ResendFrom,
			Token:      a.Token,
			ResendKey:  a.ResendKey,
		}
		if i < len(old) {
			if acc.Token == "" && acc.Account == old[i].Account {
				acc.Token = old[i].Token
			}
			if acc.ResendKey == "" {
				acc.ResendKey = old[i].ResendKey
			}
		}
		next = append(next, acc)
	}
	encoded, err := common.Marshal(next)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if err := model.UpdateOption("EmailAccountPool", string(encoded)); err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, nil)
}
