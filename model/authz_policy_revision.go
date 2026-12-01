package model

// AuthzPolicyRevision 是权限策略的全局版本号（单行表）。
//
// 为什么需要它：权限策略在内存里是 Casbin 快照，写库发生在一次请求里，
// 但其它实例要等 StartPolicySync 的整轮同步（默认 60s）才看得到。撤销授权
// 后 60 秒内仍可用的窗口是不可接受的，所以每次权限变更都在同一事务里把
// 版本号 +1，各实例每 2 秒轮询一次版本号，变了就立刻重载策略。
//
// 表只有一行（id=1）。Revision 单调递增，不做清理。
type AuthzPolicyRevision struct {
	Id        int   `json:"id" gorm:"primaryKey"`
	Revision  int64 `json:"revision" gorm:"not null;default:0"`
	UpdatedAt int64 `json:"updated_at" gorm:"bigint;default:0"`
}
