package common

import (
	"context"
	"errors"
	"net"
	"strings"
	"sync"
	"time"
)

// 发信前的收件域名可达性校验。
//
// 背景：注册/绑定页允许用户自行填写邮箱，写错或不存在的域名也会被真实投递。
// 上游服务器拒收后，退信（bounce）会回到发信账号的邮箱，长期污染管理员收件箱，
// 也浪费发信额度与信誉。所以在真正投递前先确认收件域名有邮件服务：
//   - 查到 MX 记录 -> 可以收信，放行；
//   - 没有 MX 但按 RFC 5321 回退有 A/AAAA 记录 -> 放行；
//   - 域名不存在（NXDOMAIN）或既无 MX 也无 A/AAAA -> 拒绝，不再投递；
//   - DNS 超时/临时故障 -> 无法判定，放行（宁可漏拦，也不因自家 DNS 抖动挡住正常注册）。

const (
	emailDeliverabilityCacheTTL   = 10 * time.Minute
	emailDeliverabilityDNSTimeout = 4 * time.Second
)

// EmailDeliverabilityCheckEnabled 供运维临时关闭校验；默认开启。
var EmailDeliverabilityCheckEnabled = true

var (
	emailDeliverabilityMu    sync.Mutex
	emailDeliverabilityCache = make(map[string]emailDeliverabilityEntry)
	// emailDeliverabilityLookup 仅供测试注入；生产使用默认解析器。
	emailDeliverabilityLookup = lookupMailHosts
)

type emailDeliverabilityEntry struct {
	deliverable bool
	checkedAt   time.Time
}

// ValidateEmailDeliverable 校验邮箱地址的域名是否真的能收信。
// 多个收件地址用 ";" 分隔时逐个校验。
func ValidateEmailDeliverable(address string) error {
	if !EmailDeliverabilityCheckEnabled {
		return nil
	}
	for _, raw := range strings.Split(address, ";") {
		domain, err := domainOfDeliverableAddress(raw)
		if err != nil {
			return err
		}
		deliverable, err := domainAcceptsMail(domain)
		if err != nil {
			return err
		}
		if !deliverable {
			return NewMessage("邮箱地址不可用：域名 " + domain + " 不存在或没有可用的邮件服务，请填写真实邮箱")
		}
	}
	return nil
}

func domainOfDeliverableAddress(address string) (string, error) {
	address = strings.TrimSpace(address)
	at := strings.LastIndex(address, "@")
	if at <= 0 || at >= len(address)-1 {
		return "", NewMessage("邮箱地址格式不正确")
	}
	domain := strings.ToLower(strings.TrimSuffix(address[at+1:], "."))
	if domain == "" || strings.ContainsAny(domain, " \t/@;,") || !strings.Contains(domain, ".") {
		return "", NewMessage("邮箱地址格式不正确")
	}
	return domain, nil
}

func domainAcceptsMail(domain string) (bool, error) {
	emailDeliverabilityMu.Lock()
	entry, cached := emailDeliverabilityCache[domain]
	emailDeliverabilityMu.Unlock()
	if cached && time.Since(entry.checkedAt) < emailDeliverabilityCacheTTL {
		return entry.deliverable, nil
	}

	hosts, unknown, err := emailDeliverabilityLookup(domain)
	if unknown {
		// 无法判定（DNS 超时、SERVFAIL 等）时放行，避免阻塞正常注册。
		SysError(LogText("email deliverability check skipped for %s: %v", domain, err))
		return true, nil
	}
	deliverable := len(hosts) > 0

	emailDeliverabilityMu.Lock()
	emailDeliverabilityCache[domain] = emailDeliverabilityEntry{deliverable: deliverable, checkedAt: time.Now()}
	emailDeliverabilityMu.Unlock()
	return deliverable, nil
}

// lookupMailHosts 解析收件域名的邮件主机：优先 MX，MX 为空时按 RFC 5321 回退 A/AAAA。
// unknown 为 true 表示这次解析没得出结论（超时或临时故障），调用方应放行。
func lookupMailHosts(domain string) (hosts []string, unknown bool, err error) {
	ctx, cancel := context.WithTimeout(context.Background(), emailDeliverabilityDNSTimeout)
	defer cancel()

	resolver := net.DefaultResolver
	mxs, mxErr := resolver.LookupMX(ctx, domain)
	for _, mx := range mxs {
		if mx != nil && strings.TrimSpace(mx.Host) != "" {
			hosts = append(hosts, mx.Host)
		}
	}
	if len(hosts) > 0 {
		return hosts, false, nil
	}

	addresses, addressErr := resolver.LookupHost(ctx, domain)
	if len(addresses) > 0 {
		// 没有 MX 但有地址记录：RFC 5321 允许把 A/AAAA 当作隐式 MX。
		return addresses, false, nil
	}
	for _, lookupErr := range []error{addressErr, mxErr} {
		if lookupErr == nil {
			continue
		}
		var dnsErr *net.DNSError
		if errors.As(lookupErr, &dnsErr) && !dnsErr.IsNotFound {
			// 超时、SERVFAIL、网络不可达等：这次判断不了。
			return nil, true, lookupErr
		}
	}
	// 域名不存在，或者存在但没有 MX 也没有地址记录：无法收信。
	return nil, false, addressErr
}

// resetEmailDeliverabilityCache 仅供测试清理缓存。
func resetEmailDeliverabilityCache() {
	emailDeliverabilityMu.Lock()
	emailDeliverabilityCache = make(map[string]emailDeliverabilityEntry)
	emailDeliverabilityMu.Unlock()
}
