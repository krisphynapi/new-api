package router

import (
	"os"
	"regexp"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// spec 253 回归守卫：RequirePermission 依赖 UserAuth / AdminAuth / RootAuth
// 设置的 id 与 role，若某条路由（或它所属的分组）没有这些身份中间件，
// c.GetInt("role") 恒为 0，authz.Can 恒为 false —— root 也会被 403。
//
// 这里静态扫描路由源码，确保每一条带 RequirePermission 的路由都「自身带身份
// 中间件」或「所属分组 Use 了身份中间件」。
func TestPermissionRoutesAlwaysHaveIdentityMiddleware(t *testing.T) {
	source, err := os.ReadFile("api-router.go")
	require.NoError(t, err)
	lines := strings.Split(string(source), "\n")

	identity := regexp.MustCompile(`middleware\.(UserAuth|AdminAuth|RootAuth)\(`)
	// grp := apiRouter.Group("/x")
	groupDecl := regexp.MustCompile(`^\s*(\w+)\s*:=\s*\w+\.Group\(`)
	groupUse := regexp.MustCompile(`^\s*(\w+)\.Use\((.*)$`)
	// grp.METHOD("/path", ...RequirePermission...)
	routeLine := regexp.MustCompile(`^\s*(\w+)\.(GET|POST|PUT|PATCH|DELETE)\(`)

	// 先收集「分组是否挂了身份中间件」
	groupHasIdentity := map[string]bool{}
	for _, line := range lines {
		if m := groupDecl.FindStringSubmatch(line); m != nil {
			groupHasIdentity[m[1]] = false
			continue
		}
		if m := groupUse.FindStringSubmatch(line); m != nil && identity.MatchString(m[2]) {
			groupHasIdentity[m[1]] = true
		}
	}

	checked := 0
	for index, line := range lines {
		if !strings.Contains(line, "RequirePermission(") {
			continue
		}
		m := routeLine.FindStringSubmatch(line)
		if m == nil {
			continue
		}
		group, method := m[1], m[2]
		checked++
		if identity.MatchString(line) || groupHasIdentity[group] {
			continue
		}
		t.Errorf("line %d: %s.%s uses RequirePermission but neither the route nor group %q has UserAuth/AdminAuth/RootAuth — root would be rejected",
			index+1, group, method, group)
	}

	assert.Positive(t, checked, "guard test found no permission routes; the scan is broken")
}
