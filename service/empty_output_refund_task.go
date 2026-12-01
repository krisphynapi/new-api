package service

import (
	"context"
	"fmt"
	"sync"
	"sync/atomic"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/logger"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/setting/operation_setting"

	"github.com/bytedance/gopkg/util/gopool"
)

const emptyOutputRefundBatchSize = 200

var (
	emptyOutputRefundOnce    sync.Once
	emptyOutputRefundRunning atomic.Bool
)

func StartEmptyOutputRefundTask() {
	emptyOutputRefundOnce.Do(func() {
		if !common.IsMasterNode {
			return
		}
		gopool.Go(func() {
			ctx := context.Background()
			logger.LogInfo(ctx, "empty output refund task started")
			runEmptyOutputRefundOnce()
			ticker := time.NewTicker(time.Hour)
			defer ticker.Stop()
			for range ticker.C {
				runEmptyOutputRefundOnce()
			}
		})
	})
}

func runEmptyOutputRefundOnce() {
	if !emptyOutputRefundRunning.CompareAndSwap(false, true) {
		return
	}
	defer emptyOutputRefundRunning.Store(false)
	if !operation_setting.IsEmptyOutputRefundEnabled() {
		return
	}
	s := operation_setting.GetEmptyOutputRefundSetting()
	lookback := s.LookbackDays
	if lookback <= 0 {
		lookback = 7
	}
	since := common.GetTimestamp() - int64(lookback)*86400
	total := 0
	for {
		rows, err := model.ListPendingEmptyOutputs(since, emptyOutputRefundBatchSize)
		if err != nil || len(rows) == 0 {
			if err != nil {
				logger.LogWarn(context.Background(), fmt.Sprintf("empty output refund scan failed: %v", err))
			}
			break
		}
		for _, row := range rows {
			if err := model.RefundEmptyOutput(row); err != nil {
				logger.LogWarn(context.Background(), fmt.Sprintf("empty output refund failed for log %d: %v", row.Id, err))
				continue
			}
			total++
		}
		if len(rows) < emptyOutputRefundBatchSize {
			break
		}
	}
	if total > 0 {
		logger.LogInfo(context.Background(), fmt.Sprintf("empty output refunded %d logs", total))
	}
}
