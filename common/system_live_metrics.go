package common

import (
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/shirou/gopsutil/cpu"
	"github.com/shirou/gopsutil/disk"
	"github.com/shirou/gopsutil/load"
	"github.com/shirou/gopsutil/mem"
	"github.com/shirou/gopsutil/net"
	"github.com/shirou/gopsutil/process"
)

// LiveMetrics 供系统信息页实时展示的服务器指标（每秒采样）。
type LiveMetrics struct {
	CPUPercent  float64 `json:"cpu_percent"`
	MemPercent  float64 `json:"memory_percent"`
	MemUsed     uint64  `json:"memory_used"`
	MemTotal    uint64  `json:"memory_total"`
	DiskPercent float64 `json:"disk_percent"`
	DiskUsed    uint64  `json:"disk_used"`
	DiskTotal   uint64  `json:"disk_total"`
	NetRxBps    float64 `json:"net_rx_bps"`
	NetTxBps    float64 `json:"net_tx_bps"`
	NetRxTotal  uint64  `json:"net_rx_total"`
	NetTxTotal  uint64  `json:"net_tx_total"`
	Load1       float64 `json:"load1"`
	Load5       float64 `json:"load5"`
	Load15      float64 `json:"load15"`
	DiskReadBps float64 `json:"disk_read_bps"`
	DiskWriteBps float64 `json:"disk_write_bps"`
	ProcessCount int64  `json:"process_count"`
	Timestamp   int64   `json:"timestamp"`
}

var liveMetrics atomic.Value

func init() {
	liveMetrics.Store(LiveMetrics{})
}

var (
	netMu     sync.Mutex
	lastNetRx uint64
	lastNetTx uint64
	lastNetAt time.Time

	diskMu       sync.Mutex
	lastDiskRead  uint64
	lastDiskWrite uint64
	lastDiskAt    time.Time
)

// GetLiveMetrics 返回最近一次采样结果（零延迟）。
func GetLiveMetrics() LiveMetrics {
	return liveMetrics.Load().(LiveMetrics)
}

// StartSystemLiveMetricsSampler 每秒采样一次服务器指标，供前端实时图表使用。
func StartSystemLiveMetricsSampler() {
	go func() {
		// 预热一次，保证 cpu.Percent 有起点。
		_ = sampleLiveMetrics()
		ticker := time.NewTicker(time.Second)
		defer ticker.Stop()
		for range ticker.C {
			sampleLiveMetrics()
		}
	}()
}

func sampleLiveMetrics() LiveMetrics {
	m := LiveMetrics{Timestamp: time.Now().Unix()}

	if percents, err := cpu.Percent(0, false); err == nil && len(percents) > 0 {
		m.CPUPercent = percents[0]
	}
	if memInfo, err := mem.VirtualMemory(); err == nil {
		m.MemPercent = memInfo.UsedPercent
		m.MemUsed = memInfo.Used
		m.MemTotal = memInfo.Total
	}
	diskInfo := GetDiskSpaceInfo()
	m.DiskPercent = diskInfo.UsedPercent
	m.DiskUsed = diskInfo.Used
	m.DiskTotal = diskInfo.Total

	rx, tx := readNetTotals()
	m.NetRxTotal = rx
	m.NetTxTotal = tx
	now := time.Now()
	netMu.Lock()
	if !lastNetAt.IsZero() && (rx >= lastNetRx) && (tx >= lastNetTx) {
		elapsed := now.Sub(lastNetAt).Seconds()
		if elapsed > 0 {
			m.NetRxBps = float64(rx-lastNetRx) / elapsed
			m.NetTxBps = float64(tx-lastNetTx) / elapsed
		}
	}
	lastNetRx, lastNetTx, lastNetAt = rx, tx, now
	netMu.Unlock()

	// 整机负载
	if avg, err := load.Avg(); err == nil {
		m.Load1, m.Load5, m.Load15 = avg.Load1, avg.Load5, avg.Load15
	}
	// 整机进程数
	if procs, err := process.Pids(); err == nil {
		m.ProcessCount = int64(len(procs))
	}
	// 整机磁盘 IO 速率
	if ioCounters, err := disk.IOCounters(); err == nil && len(ioCounters) > 0 {
		var readBytes, writeBytes uint64
		for _, io := range ioCounters {
			readBytes += io.ReadBytes
			writeBytes += io.WriteBytes
		}
		diskMu.Lock()
		if !lastDiskAt.IsZero() {
			elapsed := time.Since(lastDiskAt).Seconds()
			if elapsed > 0 {
				if readBytes >= lastDiskRead {
					m.DiskReadBps = float64(readBytes-lastDiskRead) / elapsed
				}
				if writeBytes >= lastDiskWrite {
					m.DiskWriteBps = float64(writeBytes-lastDiskWrite) / elapsed
				}
			}
		}
		lastDiskRead, lastDiskWrite, lastDiskAt = readBytes, writeBytes, time.Now()
		diskMu.Unlock()
	}

	liveMetrics.Store(m)
	return m
}

// readNetTotals 返回主网卡的累计收发字节。优先 eth0，其次任意非回环网卡。
func readNetTotals() (rx uint64, tx uint64) {
	counters, err := net.IOCounters(true)
	if err != nil || len(counters) == 0 {
		return 0, 0
	}
	var pick *net.IOCountersStat
	for i := range counters {
		name := counters[i].Name
		if name == "eth0" {
			pick = &counters[i]
			break
		}
	}
	if pick == nil {
		for i := range counters {
			name := counters[i].Name
			if name == "lo" || strings.HasPrefix(name, "docker") || strings.HasPrefix(name, "veth") || strings.HasPrefix(name, "br-") {
				continue
			}
			pick = &counters[i]
			break
		}
	}
	if pick == nil {
		return 0, 0
	}
	return pick.BytesRecv, pick.BytesSent
}
