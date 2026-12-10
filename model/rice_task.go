package model

// RiceTaskClaim 记录用户领取过的 Rice 任务奖励（每个任务只能领一次）。
type RiceTaskClaim struct {
	ID           int64  `json:"id" gorm:"primaryKey;autoIncrement"`
	UserId       int64  `json:"user_id" gorm:"uniqueIndex:idx_rice_task_user_key"`
	TaskKey      string `json:"task_key" gorm:"type:varchar(64);uniqueIndex:idx_rice_task_user_key"`
	RewardTokens int64  `json:"reward_tokens"`
	CreatedAt    int64  `json:"created_at" gorm:"autoCreateTime"`
}

func (RiceTaskClaim) TableName() string { return "rice_task_claims" }
