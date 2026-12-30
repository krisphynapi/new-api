package common

import (
	"errors"
	"net"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/require"
)

// withDeliverabilityLookup 用假解析结果替换真实 DNS，保证测试不依赖外网。
func withDeliverabilityLookup(t *testing.T, lookup func(string) ([]string, bool, error)) {
	t.Helper()
	previousLookup := emailDeliverabilityLookup
	previousEnabled := EmailDeliverabilityCheckEnabled
	emailDeliverabilityLookup = lookup
	EmailDeliverabilityCheckEnabled = true
	resetEmailDeliverabilityCache()
	t.Cleanup(func() {
		emailDeliverabilityLookup = previousLookup
		EmailDeliverabilityCheckEnabled = previousEnabled
		resetEmailDeliverabilityCache()
	})
}

func TestValidateEmailDeliverableRejectsUnknownDomain(t *testing.T) {
	withDeliverabilityLookup(t, func(domain string) ([]string, bool, error) {
		return nil, false, &net.DNSError{Err: "no such host", Name: domain, IsNotFound: true}
	})

	err := ValidateEmailDeliverable("w7pr988121@yeah.net")
	require.Error(t, err)
	require.Contains(t, err.Error(), "yeah.net")
	require.Contains(t, err.Error(), "不可用")
}

func TestValidateEmailDeliverableAcceptsMXHost(t *testing.T) {
	withDeliverabilityLookup(t, func(domain string) ([]string, bool, error) {
		require.Equal(t, "qq.com", domain)
		return []string{"mx1.qq.com."}, false, nil
	})

	require.NoError(t, ValidateEmailDeliverable("someone@qq.com"))
}

func TestValidateEmailDeliverableAcceptsAddressRecordFallback(t *testing.T) {
	withDeliverabilityLookup(t, func(domain string) ([]string, bool, error) {
		return []string{"192.0.2.10"}, false, nil
	})

	require.NoError(t, ValidateEmailDeliverable("someone@legacy.example"))
}

func TestValidateEmailDeliverablePassesWhenDNSIsUndetermined(t *testing.T) {
	withDeliverabilityLookup(t, func(domain string) ([]string, bool, error) {
		return nil, true, &net.DNSError{Err: "i/o timeout", Name: domain, IsTimeout: true}
	})

	require.NoError(t, ValidateEmailDeliverable("someone@qq.com"))
}

func TestValidateEmailDeliverableChecksEveryRecipient(t *testing.T) {
	withDeliverabilityLookup(t, func(domain string) ([]string, bool, error) {
		if domain == "dead.example" {
			return nil, false, &net.DNSError{Err: "no such host", Name: domain, IsNotFound: true}
		}
		return []string{"mx." + domain + "."}, false, nil
	})

	require.NoError(t, ValidateEmailDeliverable("a@qq.com; b@163.com"))
	require.Error(t, ValidateEmailDeliverable("a@qq.com; b@dead.example"))
}

func TestValidateEmailDeliverableRejectsMalformedAddress(t *testing.T) {
	withDeliverabilityLookup(t, func(domain string) ([]string, bool, error) {
		t.Fatalf("malformed address must not reach DNS: %s", domain)
		return nil, false, nil
	})

	for _, address := range []string{"", "someone", "someone@", "@qq.com", "someone@localhost", "someone@qq .com"} {
		require.Error(t, ValidateEmailDeliverable(address), address)
	}
}

func TestValidateEmailDeliverableCanBeDisabled(t *testing.T) {
	withDeliverabilityLookup(t, func(domain string) ([]string, bool, error) {
		return nil, false, errors.New("should not be called")
	})
	EmailDeliverabilityCheckEnabled = false

	require.NoError(t, ValidateEmailDeliverable("someone@dead.example"))
}

func TestValidateEmailDeliverableCachesDomainResult(t *testing.T) {
	calls := 0
	withDeliverabilityLookup(t, func(domain string) ([]string, bool, error) {
		calls++
		return []string{"mx." + domain + "."}, false, nil
	})

	require.NoError(t, ValidateEmailDeliverable("a@qq.com"))
	require.NoError(t, ValidateEmailDeliverable("b@qq.com"))
	require.Equal(t, 1, calls)
}

func TestLookupMailHostsFallsBackToAddressRecords(t *testing.T) {
	if testing.Short() {
		t.Skip("requires DNS resolution")
	}
	hosts, unknown, err := lookupMailHosts("qq.com")
	require.False(t, unknown)
	require.NoError(t, err)
	require.NotEmpty(t, hosts)
	for _, host := range hosts {
		require.True(t, strings.HasSuffix(host, "qq.com") || strings.Contains(host, "qq.com"), host)
	}
}

func TestEmailDeliverabilityCacheExpires(t *testing.T) {
	calls := 0
	withDeliverabilityLookup(t, func(domain string) ([]string, bool, error) {
		calls++
		return []string{"mx." + domain + "."}, false, nil
	})

	require.NoError(t, ValidateEmailDeliverable("a@qq.com"))
	emailDeliverabilityMu.Lock()
	entry := emailDeliverabilityCache["qq.com"]
	entry.checkedAt = time.Now().Add(-2 * emailDeliverabilityCacheTTL)
	emailDeliverabilityCache["qq.com"] = entry
	emailDeliverabilityMu.Unlock()

	require.NoError(t, ValidateEmailDeliverable("b@qq.com"))
	require.Equal(t, 2, calls)
}
