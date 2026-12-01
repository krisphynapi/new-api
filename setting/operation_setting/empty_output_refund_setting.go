package operation_setting

import "github.com/QuantumNous/new-api/setting/config"

// EmptyOutputRefundSetting controls automatic compensation for requests that
// consumed prompt tokens but produced no completion tokens.
type EmptyOutputRefundSetting struct {
	Enabled        bool     `json:"enabled"`
	Groups         []string `json:"groups"`
	CheckIntervalM int      `json:"check_interval_minutes"`
	LookbackDays   int      `json:"lookback_days"`
	Sources        []string `json:"sources"`
}

var emptyOutputRefundSetting = EmptyOutputRefundSetting{
	Enabled:        false,
	Groups:         []string{},
	CheckIntervalM: 15,
	LookbackDays:   1,
	Sources:        []string{"rice"},
}

func init() {
	config.GlobalConfig.Register("empty_output_refund_setting", &emptyOutputRefundSetting)
}

func GetEmptyOutputRefundSetting() *EmptyOutputRefundSetting {
	return &emptyOutputRefundSetting
}

func IsEmptyOutputRefundEnabled() bool {
	s := &emptyOutputRefundSetting
	if !s.Enabled || len(s.Groups) == 0 {
		return false
	}
	for _, g := range s.Groups {
		if g != "" {
			return true
		}
	}
	return false
}
