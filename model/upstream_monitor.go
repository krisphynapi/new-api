package model

import "time"

// UpstreamModelSnapshot stores the latest normalized model pricing state for
// one upstream account, one model and one group. GroupName is empty for
// site-wide model presence when the upstream does not expose groups.
type UpstreamModelSnapshot struct {
	ID          int     `gorm:"primaryKey" json:"id"`
	AccountID   int     `gorm:"not null;uniqueIndex:idx_ums_account_model_group,priority:1;index" json:"account_id"`
	ModelName   string  `gorm:"type:varchar(255);not null;uniqueIndex:idx_ums_account_model_group,priority:2" json:"model_name"`
	GroupName   string  `gorm:"type:varchar(255);not null;uniqueIndex:idx_ums_account_model_group,priority:3" json:"group_name"`
	BillingMode string  `gorm:"type:varchar(16);not null" json:"billing_mode"`
	InputPrice  float64 `gorm:"not null;default:0" json:"input_price"`
	OutputPrice float64 `gorm:"not null;default:0" json:"output_price"`
	CachePrice  float64 `gorm:"not null;default:0" json:"cache_price"`
	FixedPrice  float64 `gorm:"not null;default:0" json:"fixed_price"`
	Present     bool    `gorm:"not null;index" json:"present"`
	FirstSeenAt int64   `gorm:"not null" json:"first_seen_at"`
	LastSeenAt  int64   `gorm:"not null" json:"last_seen_at"`
	UpdatedAt   int64   `gorm:"not null" json:"updated_at"`
}

func (s *UpstreamModelSnapshot) TableName() string {
	return "upstream_model_snapshots"
}

// UpstreamModelEvent is an immutable change record detected between two
// catalog snapshots. Event types: model_added, model_removed,
// price_increased, price_decreased.
type UpstreamModelEvent struct {
	ID         int     `gorm:"primaryKey" json:"id"`
	AccountID  int     `gorm:"not null;index" json:"account_id"`
	EventType  string  `gorm:"type:varchar(32);not null;index" json:"event_type"`
	ModelName  string  `gorm:"type:varchar(255);not null;index" json:"model_name"`
	GroupName  string  `gorm:"type:varchar(255)" json:"group_name"`
	Field      string  `gorm:"type:varchar(16)" json:"field"`
	OldValue   float64 `gorm:"not null;default:0" json:"old_value"`
	NewValue   float64 `gorm:"not null;default:0" json:"new_value"`
	Details    string  `gorm:"type:text" json:"details"`
	DetectedAt int64   `gorm:"not null;index" json:"detected_at"`
}

func (e *UpstreamModelEvent) TableName() string {
	return "upstream_model_events"
}

// UpstreamAccountStat is the latest cached summary shown in the console
// dashboard. It is updated whenever profile, usage or pricing is fetched and
// by the background monitor task.
type UpstreamAccountStat struct {
	AccountID          int     `gorm:"primaryKey" json:"account_id"`
	Quota              float64 `gorm:"not null;default:0" json:"quota"`
	Balance            float64 `gorm:"not null;default:0" json:"balance"`
	UsedQuota          float64 `gorm:"not null;default:0" json:"used_quota"`
	QuotaUSD           float64 `gorm:"not null;default:0" json:"quota_usd"`
	UsedQuotaUSD       float64 `gorm:"not null;default:0" json:"used_quota_usd"`
	RequestCount       int64   `gorm:"not null;default:0" json:"request_count"`
	UsageQuota         float64 `gorm:"not null;default:0" json:"usage_quota"`
	UsageQuotaUSD      float64 `gorm:"not null;default:0" json:"usage_quota_usd"`
	UsageRequests      int64   `gorm:"not null;default:0" json:"usage_requests"`
	ModelsCount        int     `gorm:"not null;default:0" json:"models_count"`
	CatalogInitialized bool    `gorm:"not null;default:false" json:"catalog_initialized"`
	LastSyncedAt       int64   `gorm:"not null;index" json:"last_synced_at"`
	UpdatedAt          int64   `gorm:"not null" json:"updated_at"`
}

func (s *UpstreamAccountStat) TableName() string {
	return "upstream_account_stats"
}

func GetUpstreamAccountStat(accountID int) (*UpstreamAccountStat, error) {
	var stat UpstreamAccountStat
	err := DB.Where("account_id = ?", accountID).First(&stat).Error
	return &stat, err
}

func ListUpstreamAccountStats() ([]*UpstreamAccountStat, error) {
	var items []*UpstreamAccountStat
	err := DB.Find(&items).Error
	return items, err
}

// UpsertUpstreamAccountStat merges non-nil fields into the cached stat row.
func UpsertUpstreamAccountStat(accountID int, updates map[string]any) error {
	if accountID <= 0 || len(updates) == 0 {
		return nil
	}
	now := time.Now().Unix()
	if _, ok := updates["updated_at"]; !ok {
		updates["updated_at"] = now
	}
	if _, ok := updates["last_synced_at"]; !ok {
		updates["last_synced_at"] = now
	}
	stat, err := GetUpstreamAccountStat(accountID)
	if err != nil {
		stat = &UpstreamAccountStat{AccountID: accountID, UpdatedAt: now, LastSyncedAt: now}
		if createErr := DB.Create(stat).Error; createErr != nil {
			return createErr
		}
	}
	return DB.Model(&UpstreamAccountStat{}).
		Where("account_id = ?", accountID).
		Updates(updates).Error
}

func DeleteUpstreamAccountMonitorData(accountID int) error {
	if err := DB.Where("account_id = ?", accountID).Delete(&UpstreamModelSnapshot{}).Error; err != nil {
		return err
	}
	if err := DB.Where("account_id = ?", accountID).Delete(&UpstreamModelEvent{}).Error; err != nil {
		return err
	}
	return DB.Where("account_id = ?", accountID).Delete(&UpstreamAccountStat{}).Error
}

func ListUpstreamModelSnapshots(accountID int) ([]*UpstreamModelSnapshot, error) {
	var items []*UpstreamModelSnapshot
	err := DB.Where("account_id = ?", accountID).Find(&items).Error
	return items, err
}

type UpstreamModelEventQuery struct {
	AccountID int
	EventType string
	Days      int
	Page      int
	PageSize  int
}

type UpstreamModelEventCounts struct {
	Added     int64 `json:"added"`
	Removed   int64 `json:"removed"`
	PriceUp   int64 `json:"price_up"`
	PriceDown int64 `json:"price_down"`
}

type UpstreamModelEventRow struct {
	UpstreamModelEvent
	AccountName string `json:"account_name,omitempty"`
}

func queryUpstreamModelEvents(q UpstreamModelEventQuery) ([]UpstreamModelEventRow, int64, error) {
	if q.Page <= 0 {
		q.Page = 1
	}
	if q.PageSize <= 0 || q.PageSize > 100 {
		q.PageSize = 20
	}
	tx := DB.Model(&UpstreamModelEvent{})
	if q.AccountID > 0 {
		tx = tx.Where("account_id = ?", q.AccountID)
	}
	if q.EventType != "" {
		tx = tx.Where("event_type = ?", q.EventType)
	}
	if q.Days > 0 {
		tx = tx.Where("detected_at >= ?", time.Now().AddDate(0, 0, -q.Days).Unix())
	}
	var total int64
	if err := tx.Count(&total).Error; err != nil {
		return nil, 0, err
	}
	var events []*UpstreamModelEvent
	if err := tx.Order("detected_at DESC, id DESC").
		Offset((q.Page - 1) * q.PageSize).
		Limit(q.PageSize).
		Find(&events).Error; err != nil {
		return nil, 0, err
	}
	rows := make([]UpstreamModelEventRow, 0, len(events))
	accountNames := map[int]string{}
	if q.AccountID == 0 && len(events) > 0 {
		ids := make([]int, 0, len(events))
		seen := map[int]struct{}{}
		for _, event := range events {
			if _, ok := seen[event.AccountID]; !ok {
				seen[event.AccountID] = struct{}{}
				ids = append(ids, event.AccountID)
			}
		}
		var accounts []*UpstreamAccount
		if err := DB.Select("id", "name").Where("id IN ?", ids).Find(&accounts).Error; err == nil {
			for _, account := range accounts {
				accountNames[account.ID] = account.Name
			}
		}
	}
	for _, event := range events {
		rows = append(rows, UpstreamModelEventRow{
			UpstreamModelEvent: *event,
			AccountName:        accountNames[event.AccountID],
		})
	}
	return rows, total, nil
}

func ListUpstreamModelEvents(q UpstreamModelEventQuery) ([]UpstreamModelEventRow, int64, error) {
	return queryUpstreamModelEvents(q)
}

func CountUpstreamModelEvents(accountID, days int) (UpstreamModelEventCounts, error) {
	counts := UpstreamModelEventCounts{}
	tx := DB.Model(&UpstreamModelEvent{})
	if accountID > 0 {
		tx = tx.Where("account_id = ?", accountID)
	}
	if days > 0 {
		tx = tx.Where("detected_at >= ?", time.Now().AddDate(0, 0, -days).Unix())
	}
	type row struct {
		EventType string
		Total     int64
	}
	var rows []row
	if err := tx.Select("event_type, COUNT(*) AS total").Group("event_type").Scan(&rows).Error; err != nil {
		return counts, err
	}
	for _, item := range rows {
		switch item.EventType {
		case "model_added":
			counts.Added = item.Total
		case "model_removed":
			counts.Removed = item.Total
		case "price_increased":
			counts.PriceUp = item.Total
		case "price_decreased":
			counts.PriceDown = item.Total
		}
	}
	return counts, nil
}
