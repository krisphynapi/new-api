package service

import (
	"testing"
	"time"

	"github.com/stretchr/testify/require"
)

// token_name_pattern_test.go —— 刷号令牌名模板检测（纯内存，不连库）。

func TestNormalizeTokenNameTemplates(t *testing.T) {
	cases := []struct {
		name string
		kind TokenNamePatternKind
		pat  string
	}{
		{"t_123", PatternSeparatedPrefix, "t_*"},
		{"t_8848", PatternSeparatedPrefix, "t_*"},
		{"ks-api-01", PatternSeparatedPrefix, "ks-*"},
		{"Germany_01", PatternSeparatedPrefix, "germany_*"},
		{"Germany2026", PatternAlphaNumeric, "germany<num>"},
		{"abc8848", PatternAlphaNumeric, "abc<num>"},
		{"232323", PatternPureNumeric, "pure_numeric:6"},
		{"xq9k2m7p", PatternRandomBucket, "rand:8:x"},
	}
	for _, c := range cases {
		k, p := NormalizeTokenName(c.name)
		require.Equal(t, c.kind, k, c.name)
		require.Equal(t, c.pat, p, c.name)
	}
}

func TestNormalizeTokenNameIgnoresNormalNames(t *testing.T) {
	for _, n := range []string{"", "default", "test", "demo", "free", "1111", "1", "my key"} {
		_, p := NormalizeTokenName(n)
		require.Empty(t, p, "正常命名 %q 不应聚类", n)
	}
}

func TestDetectTokenNameClustersRequiresMultipleSignals(t *testing.T) {
	now := time.Now().Unix()
	cfg := DefaultTokenPatternConfig()
	// 只 2 个名字、1 个账号 → 不达门槛
	small := []TokenNameRecord{
		{UserID: 1, Name: "t_1", CreatedAt: now},
		{UserID: 1, Name: "t_2", CreatedAt: now},
	}
	require.Empty(t, DetectTokenNameClusters(small, cfg))

	// 5 个名字但全在同一账号 → 跨账号数不够
	sameUser := []TokenNameRecord{}
	for i := 0; i < 6; i++ {
		sameUser = append(sameUser, TokenNameRecord{UserID: 1, Name: "t_" + string(rune('a'+i)), CreatedAt: now})
	}
	require.Empty(t, DetectTokenNameClusters(sameUser, cfg))
}

func TestDetectTokenNameClustersFindsBatch(t *testing.T) {
	now := time.Now().Unix()
	cfg := DefaultTokenPatternConfig()
	records := []TokenNameRecord{}
	for i := 0; i < 8; i++ {
		records = append(records, TokenNameRecord{
			UserID: 100 + i, Name: "t_" + string(rune('a'+i)), CreatedAt: now - int64(i)*60,
		})
	}
	// 混入另一个模板
	for i := 0; i < 6; i++ {
		records = append(records, TokenNameRecord{
			UserID: 200 + i, Name: "Germany" + string(rune('A'+i)) + "01", CreatedAt: now,
		})
	}
	clusters := DetectTokenNameClusters(records, cfg)
	require.NotEmpty(t, clusters)
	patterns := map[string]bool{}
	for _, c := range clusters {
		patterns[c.Pattern] = true
		require.GreaterOrEqual(t, c.Count, cfg.MinClusterSize)
		require.GreaterOrEqual(t, c.Users, cfg.MinDistinctUsers)
	}
	require.True(t, patterns["t_*"], "应抓到 t_ 模板")
}

func TestDetectTokenNameClustersSkipsProtectedAndOld(t *testing.T) {
	now := time.Now().Unix()
	cfg := DefaultTokenPatternConfig()
	// 保护用户占比过高 → 放弃
	protected := []TokenNameRecord{}
	for i := 0; i < 8; i++ {
		protected = append(protected, TokenNameRecord{
			UserID: 300 + i, Name: "t_" + string(rune('a'+i)), CreatedAt: now, Protected: true,
		})
	}
	require.Empty(t, DetectTokenNameClusters(protected, cfg))

	// 超出时间窗口的旧簇 → 放弃
	old := []TokenNameRecord{}
	for i := 0; i < 8; i++ {
		old = append(old, TokenNameRecord{
			UserID: 400 + i, Name: "t_" + string(rune('a'+i)), CreatedAt: now - int64(90*24*time.Hour/time.Second),
		})
	}
	require.Empty(t, DetectTokenNameClusters(old, cfg))
}

func TestTokenClustersToSignalsAreShadowCompatible(t *testing.T) {
	clusters := []TokenNameTemplate{
		{Kind: PatternSeparatedPrefix, Pattern: "t_*", Count: 25, Users: 12},
	}
	sigs := TokenClustersToSignals(clusters)
	require.Len(t, sigs, 1)
	require.Equal(t, "token_name_template", sigs[0].Kind)
	require.Equal(t, 3, sigs[0].Weight, "大簇权重封顶 3")
	require.NotEmpty(t, sigs[0].Evidence["pattern"])
}

// 审查发现的盲区：5~19 个名字的中小批量簇（DefaultTokenPatternConfig 允许的最小簇）
// 之前因 MinScore=60 + Weight=1 永远命中不了规则。这里做边界表驱动。
func TestTokenNameClusterBoundariesHitRule(t *testing.T) {
	for _, count := range []int{5, 10, 19, 20, 25} {
		t.Run(v2Itoa(count), func(t *testing.T) {
			clusters := []TokenNameTemplate{{
				Kind: PatternSeparatedPrefix, Pattern: "t_*", Count: count, Users: count,
			}}
			e := NewRiskV2Engine()
			_, findings := e.Evaluate(16, TokenClustersToSignals(clusters), ProtectionProfile{})
			require.Len(t, findings, 1, "簇大小 %d 必须命中 v2.token_name_cluster", count)
			require.Equal(t, "v2.token_name_cluster", findings[0].RuleID)
		})
	}
}

// 冷启动 Seed 后，历史长尾不能把新刷号簇撑出时间窗口；且 Seed 逆序不能让
// Observe 淘汰掉最新数据。之前 Seed 会让检测对所有新簇永久失效。
func TestTokenNameObserverSeedThenNewBurstDetected(t *testing.T) {
	o := NewTokenNameObserver()
	now := time.Now().Unix()
	history := make([]TokenNameRecord, 0, 400)
	// LoadRecentTokenNames 返回 id DESC（新→旧），这里模拟跨 27 天的旧数据逆序。
	for i := 0; i < 400; i++ {
		history = append(history, TokenNameRecord{
			UserID: 1000 + i, Name: "t_" + string(rune('a'+i%26)),
			CreatedAt: now - int64(i)*int64(time.Hour/time.Second)*2, // 最老约 33 天前
		})
	}
	o.Seed(history)

	// 新一波 20 个账号、同模板、同一时刻
	for i := 0; i < 20; i++ {
		o.Observe(TokenNameRecord{
			UserID: 9000 + i, Name: "t_new" + v2Itoa(i), CreatedAt: now,
		})
	}
	clusters := o.Report()
	require.NotEmpty(t, clusters, "Seed 后新刷号簇必须仍能被检出")
	found := false
	for _, c := range clusters {
		if c.Pattern == "t_*" {
			found = true
			require.GreaterOrEqual(t, c.Count, 20)
		}
	}
	require.True(t, found, "应检出 t_* 模板")
}

// 长前缀的分隔符必须在截断前取，否则 12+ 字符前缀会归成错误模板。
func TestNormalizeTokenNameLongPrefixKeepsSeparator(t *testing.T) {
	_, p := NormalizeTokenName("abcdefghijklm_1")
	require.Equal(t, "abcdefghijkl_*", p)
	_, p2 := NormalizeTokenName("abcdefghijklm-1")
	require.Equal(t, "abcdefghijkl-*", p2)
}

// 保护占比按账号去重：一个用户建 10 个令牌只算 1 票，不能把整簇洗白。
func TestDetectTokenNameClustersProtectedCountsDistinctUsers(t *testing.T) {
	now := time.Now().Unix()
	records := []TokenNameRecord{}
	for i := 0; i < 8; i++ {
		records = append(records, TokenNameRecord{
			UserID: 100 + i, Name: "t_" + string(rune('a'+i)), CreatedAt: now,
			Protected: i < 3,
		})
	}
	// 3/8 = 0.375 > 0.34，仍应放弃（保证门槛有效）
	require.Empty(t, DetectTokenNameClusters(records, DefaultTokenPatternConfig()))

	// 只保护 2 个账号：2/8 = 0.25 <= 0.34，应检出
	records[2].Protected = false
	require.NotEmpty(t, DetectTokenNameClusters(records, DefaultTokenPatternConfig()))
}

func TestTokenClustersRuleIsShadowByDefault(t *testing.T) {
	e := NewRiskV2Engine()
	found := false
	for _, r := range e.Rules() {
		if r.ID == "v2.token_name_cluster" {
			found = true
			require.Equal(t, RuleShadow, r.Mode)
			require.NotEqual(t, "disable", string(r.MaxAction))
		}
	}
	require.True(t, found, "令牌名规则必须注册")
}
