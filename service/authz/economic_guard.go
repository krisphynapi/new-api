package authz

import (
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/gin-gonic/gin"
)

// 经济操作自利防护（spec 339）
//
// 老板踩过的坑：把「调整用户额度」权限禁了，管理员就建大额兑换码自己兑。
// 所以光靠权限拆分不够 —— 必须有一条**与权限无关的硬约束**：
// 任何管理员都不能通过管理接口给自己（或自己名下的资产）发放额度/资产。
//
// 这条规则对 root 也生效吗？root 是 superuser，本来就能做任何事；
// 但「自己给自己加钱」在任何情况下都没有正当业务理由，且是审计盲点，
// 所以一视同仁禁止。root 若确需调整自己账号，走数据库直接操作并留痕。

// SelfGrantBlocked 判断某次经济操作是否在给自己发放资产。
// targetUserID 为 0 表示「不是针对具体用户」（例如建套餐），不拦。
func SelfGrantBlocked(c *gin.Context, targetUserID int) bool {
	operator := c.GetInt("id")
	return operator > 0 && targetUserID > 0 && operator == targetUserID
}

// SelfGrantMessage 返回统一的拒绝原因（不泄露内部权限细节）。
func SelfGrantMessage() string {
	return "不能通过管理接口给自己发放额度或资产"
}

// IsEconomicRoute 用于审计标记：路径是否属于经济写操作。
func IsEconomicRoute(path string) bool {
	segments := []string{
		"/api/redemption", "/api/subscription/admin", "/api/user/topup/complete",
		"/api/option/", "/api/user/",
	}
	for _, s := range segments {
		if strings.HasPrefix(path, s) {
			return true
		}
	}
	return false
}

// EconomicGrantLabel 给权限分配 UI 用的分组标签。
func EconomicGrantLabel(p Permission) string {
	if !IsEconomicGrant(p) {
		return ""
	}
	return "经济权限"
}

// OperatorRoleLabel 仅用于审计展示，不参与判定。
func OperatorRoleLabel(role int) string {
	switch {
	case role >= common.RoleRootUser:
		return "root"
	case role >= common.RoleAdminUser:
		return "admin"
	default:
		return "user"
	}
}
