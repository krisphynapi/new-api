package router

import (
	"go/ast"
	"go/parser"
	"go/token"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strconv"
	"strings"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/middleware"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/service/authz"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// accessTokenExemptRoutes are /api routes that never reach dashboard
// authentication, so a personal access token has no rule to satisfy there.
var accessTokenExemptRoutes = []string{
	// Anonymous pages and setup.
	"GET /api/setup",
	"POST /api/setup",
	"GET /api/status",
	"GET /api/uptime/status",
	"GET /api/notice",
	"GET /api/user-agreement",
	"GET /api/privacy-policy",
	"GET /api/about",
	"GET /api/home_page_content",
	"GET /api/ratio_config",
	"GET /api/user/groups",

	// Public fingerprint data and read-only detail.
	"GET /api/fingerprint/bundle",
	"GET /api/fingerprint/detector",
	"GET /api/fingerprint/jobs/:id",

	// Anonymous account entry points.
	"GET /api/verification",
	"GET /api/reset_password",
	"POST /api/user/reset",
	"POST /api/user/register",
	"GET /api/user/login/encryption-key",
	"POST /api/user/login",
	"POST /api/user/login/2fa",
	"POST /api/user/login/verify",
	"POST /api/user/login/passkey/begin",
	"POST /api/user/login/passkey/finish",
	"POST /api/user/passkey/login/begin",
	"POST /api/user/passkey/login/finish",
	"GET /api/oauth/wechat",
	"GET /api/oauth/telegram/login",
	"GET /api/oauth/telegram/bind/:flow_token",

	// Browser session cookie endpoints.
	"POST /api/user/auth/refresh",
	"POST /api/user/auth/logout",
	// Shop SSO: browser redirect uses refresh cookie; exchange uses client secret + one-time code.
	"GET /api/user/auth/shop-sso/start",
	"POST /api/user/auth/shop-sso/exchange",
	"POST /api/user/auth/shop-sso/password-login",
	"POST /api/user/auth/shop-sso/wallet",

	// Payment callbacks.
	"POST /api/stripe/webhook",
	"POST /api/creem/webhook",
	"POST /api/waffo/webhook",
	"POST /api/waffo-pancake/webhook/:env",
	"GET /api/user/epay/notify",
	"POST /api/user/epay/notify",
	"GET /api/subscription/epay/notify",
	"POST /api/subscription/epay/notify",
	"GET /api/subscription/epay/return",
	"POST /api/subscription/epay/return",

	// Token-authenticated Rawdata JSONL download (short-lived token in query).
	"GET /api/conversation-traces/raw/upload/download",

	// API key authentication (TokenAuthReadOnly).
	"GET /api/usage/token/",
	"GET /api/log/token",

	// 专用密钥 / 匿名端点，不经过 dashboard 个人令牌认证。
	// 注册前置：微信扫码预绑定，此时用户尚未登录。
	"GET /api/oauth/wechat/register-prebind",

	// QQ 机器人匿名入口（使用 X-Bot-Token 鉴权）。
	"POST /api/qqbot/bind",
	"POST /api/qqbot/unbind",
	"GET /api/qqbot/lookup",
	"POST /api/qqbot/checkin",
	"GET /api/qqbot/checkin/status",

	// Telegram 机器人匿名入口（使用 X-Bot-Token 鉴权）。
	"POST /api/telegrambot/bind",
	"POST /api/telegrambot/unbind",
	"GET /api/telegrambot/lookup",
	"POST /api/telegrambot/checkin",
	"GET /api/telegrambot/checkin/status",

	// Wild Monkey 代理转发用 wm- 专用密钥鉴权，不经过 dashboard 个人令牌认证。
	// gin 的 Any() 会展开成下列 method，逐条登记为 exempt。
	"CONNECT /api/wild-monkey/raw/*path",
	"CONNECT /api/wild-monkey/v1",
	"CONNECT /api/wild-monkey/v1/*path",
	"DELETE /api/wild-monkey/raw/*path",
	"DELETE /api/wild-monkey/v1",
	"DELETE /api/wild-monkey/v1/*path",
	"GET /api/wild-monkey/raw/*path",
	"GET /api/wild-monkey/v1",
	"GET /api/wild-monkey/v1/*path",
	"HEAD /api/wild-monkey/raw/*path",
	"HEAD /api/wild-monkey/v1",
	"HEAD /api/wild-monkey/v1/*path",
	"OPTIONS /api/wild-monkey/raw/*path",
	"OPTIONS /api/wild-monkey/v1",
	"OPTIONS /api/wild-monkey/v1/*path",
	"PATCH /api/wild-monkey/raw/*path",
	"PATCH /api/wild-monkey/v1",
	"PATCH /api/wild-monkey/v1/*path",
	"POST /api/wild-monkey/raw/*path",
	"POST /api/wild-monkey/v1",
	"POST /api/wild-monkey/v1/*path",
	"PUT /api/wild-monkey/raw/*path",
	"PUT /api/wild-monkey/v1",
	"PUT /api/wild-monkey/v1/*path",
	"TRACE /api/wild-monkey/raw/*path",
	"TRACE /api/wild-monkey/v1",
	"TRACE /api/wild-monkey/v1/*path",

	// 注入中心（原名 Wild Monkey）代理转发同样用 wm- 专用密钥鉴权。
	// 上面 27 条是历史别名，这里必须逐条对齐新主路径 —— 缺一条，
	// 从新地址进来的代理请求就会落进 dashboard 个人令牌认证并被拒。
	"CONNECT /api/inject-center/raw/*path",
	"CONNECT /api/inject-center/v1",
	"CONNECT /api/inject-center/v1/*path",
	"DELETE /api/inject-center/raw/*path",
	"DELETE /api/inject-center/v1",
	"DELETE /api/inject-center/v1/*path",
	"GET /api/inject-center/raw/*path",
	"GET /api/inject-center/v1",
	"GET /api/inject-center/v1/*path",
	"HEAD /api/inject-center/raw/*path",
	"HEAD /api/inject-center/v1",
	"HEAD /api/inject-center/v1/*path",
	"OPTIONS /api/inject-center/raw/*path",
	"OPTIONS /api/inject-center/v1",
	"OPTIONS /api/inject-center/v1/*path",
	"PATCH /api/inject-center/raw/*path",
	"PATCH /api/inject-center/v1",
	"PATCH /api/inject-center/v1/*path",
	"POST /api/inject-center/raw/*path",
	"POST /api/inject-center/v1",
	"POST /api/inject-center/v1/*path",
	"PUT /api/inject-center/raw/*path",
	"PUT /api/inject-center/v1",
	"PUT /api/inject-center/v1/*path",
	"TRACE /api/inject-center/raw/*path",
	"TRACE /api/inject-center/v1",
	"TRACE /api/inject-center/v1/*path",
}

// accessTokenHelperRoutes are declared through handlePermissionRoute outside
// channelPermissionRoutes.
var accessTokenHelperRoutes = map[string]authz.Permission{
	"GET /api/task_plugin_options":                                       authz.TaskPluginBind,
	"GET /api/audit":                                                     authz.AuditRead,
	"GET /api/conversation-traces/settings":                              authz.OpsRead,
	"GET /api/conversation-traces/filters":                               authz.OpsRead,
	"PUT /api/conversation-traces/settings":                              authz.OpsWrite,
	"GET /api/conversation-traces/":                                      authz.OpsRead,
	"GET /api/conversation-traces/raw":                                   authz.OpsRead,
	"GET /api/conversation-traces/raw/filters":                           authz.OpsRead,
	"GET /api/conversation-traces/raw/upload":                            authz.OpsRead,
	"PUT /api/conversation-traces/raw/upload/settings":                   authz.OpsWrite,
	"PUT /api/conversation-traces/raw/upload/archive/settings":           authz.OpsWrite,
	"POST /api/conversation-traces/raw/upload/prepare":                   authz.OpsWrite,
	"GET /api/conversation-traces/raw/upload/chunks/:id/download":        authz.OpsRead,
	"POST /api/conversation-traces/raw/upload/chunks/:id/download-token": authz.OpsRead,
	"POST /api/conversation-traces/raw/upload/chunks/:id/upload":         authz.OpsWrite,
	"POST /api/conversation-traces/raw/upload/chunks/:id/delete":         authz.OpsWrite,
	"POST /api/conversation-traces/raw/upload/delete-generated":          authz.OpsWrite,
	"POST /api/conversation-traces/raw/upload/delete-uploaded":           authz.OpsWrite,
	"GET /api/conversation-traces/raw/storage":                           authz.OpsRead,
	"GET /api/conversation-traces/raw/analytics":                         authz.OpsRead,
	"GET /api/conversation-traces/raw/s3/browse":                         authz.OpsRead,
	"POST /api/conversation-traces/raw/s3/reconcile":                     authz.OpsWrite,
	"GET /api/conversation-traces/raw/archive/browse":                    authz.OpsRead,
	"GET /api/conversation-traces/raw/:id":                               authz.OpsRead,
	"GET /api/conversation-traces/raw/:id/export":                        authz.OpsRead,
	"POST /api/conversation-traces/raw/export":                           authz.OpsRead,
	"POST /api/conversation-traces/raw/delete":                           authz.OpsWrite,
	"POST /api/conversation-traces/raw/reconcile":                        authz.OpsWrite,
	"GET /api/conversation-traces/:id":                                   authz.OpsRead,
	"GET /api/conversation-traces/:id/export":                            authz.OpsRead,
	"POST /api/conversation-traces/export":                               authz.OpsRead,
	"POST /api/conversation-traces/delete":                               authz.OpsWrite,
	"POST /api/conversation-traces/cleanup/preview":                      authz.OpsWrite,
	"POST /api/conversation-traces/cleanup":                              authz.OpsWrite,
	"POST /api/conversation-traces/reconcile":                            authz.OpsWrite,
}

func newAccessTokenScopeTestEngine(t *testing.T) *gin.Engine {
	t.Helper()
	gin.SetMode(gin.TestMode)
	engine := gin.New()
	// A permission route that is also in the static table panics here.
	require.NotPanics(t, func() {
		SetApiRouter(engine)
		SetDashboardRouter(engine)
		SetRelayRouter(engine)
		SetTaskPluginProtocolRouter(engine)
		SetVideoRouter(engine)
		SetTaskRouter(engine)
	})
	return engine
}

func TestAccessTokenRouteRulesCoverEveryDashboardRoute(t *testing.T) {
	engine := newAccessTokenScopeTestEngine(t)
	exempt := map[string]bool{}
	for _, key := range accessTokenExemptRoutes {
		exempt[key] = true
	}
	registered := map[string]bool{}
	panel := map[string]bool{}
	for _, route := range engine.Routes() {
		if !strings.HasPrefix(route.Path, "/api/") && !strings.HasPrefix(route.Path, "/pg/") {
			continue
		}
		key := route.Method + " " + route.Path
		registered[key] = true
		if !exempt[key] {
			panel[key] = true
		}
	}
	for _, key := range accessTokenExemptRoutes {
		assert.True(t, registered[key], "exempt route %s is no longer registered", key)
	}

	declared := map[string]int{}
	for _, key := range middleware.AccessTokenRouteRuleKeys() {
		declared[key]++
	}
	for key := range panel {
		assert.Equal(t, 1, declared[key], "panel route %s must be declared exactly once", key)
	}
	for key := range declared {
		assert.True(t, panel[key], "declared route %s is not a registered panel route", key)
	}

	permissionRoutes := map[string]authz.Permission{}
	for _, route := range channelPermissionRoutes {
		permissionRoutes[route.method+" "+joinPaths("/api/channel", route.path)] = route.permission
	}
	for key, permission := range accessTokenHelperRoutes {
		permissionRoutes[key] = permission
	}
	for key, permission := range permissionRoutes {
		rule, ok := middleware.AccessTokenRouteRule(key)
		require.True(t, ok, key)
		assert.Equal(t, "scope", rule.Kind(), key)
		assert.Equal(t, service.AccessTokenScopeOf(permission), rule.Scope(), key)
	}
}

func TestDashboardPerfMetricsRequiresAdminReadAccess(t *testing.T) {
	testDashboardAdminReadAccess(t, "/api/data/perf-metrics/summary", "log:read")
}

func TestTokenPatternDetailsRequiresRiskRead(t *testing.T) {
	testDashboardAdminReadAccess(t, "/api/account-access/token-patterns/tokens?kind=separated_prefix&pattern=zcode_*", "risk:read")
}

func testDashboardAdminReadAccess(t *testing.T, endpoint, readScope string) {
	t.Helper()
	setupRelayRouterTestDB(t)
	require.NoError(t, model.DB.AutoMigrate(&model.UserAccessToken{}, &model.AuditLog{}, &model.PerfMetric{}))
	engine := gin.New()
	SetApiRouter(engine)
	for _, tc := range []struct {
		name, scope string
		role, want  int
	}{
		{"guest", "", 0, http.StatusUnauthorized},
		{"member", readScope, common.RoleCommonUser, http.StatusForbidden},
		{"admin-profile", "profile:read", common.RoleAdminUser, http.StatusForbidden},
		// fork spec 253: admin requires explicit Casbin grant
		{"admin-no-grant", readScope, common.RoleAdminUser, http.StatusForbidden},
		{"root-profile", "profile:read", common.RoleRootUser, http.StatusForbidden},
		{"root-read", readScope, common.RoleRootUser, http.StatusOK},
	} {
		t.Run(tc.name, func(t *testing.T) {
			req := httptest.NewRequest(http.MethodGet, endpoint, nil)
			if tc.role != 0 {
				user := model.User{Username: tc.name, AffCode: tc.name, Role: tc.role, Group: "default", Status: common.UserStatusEnabled}
				require.NoError(t, model.DB.Create(&user).Error)
				suffix, err := common.GenerateRandomCharsKey(43)
				require.NoError(t, err)
				raw := model.AccessTokenPrefix + suffix
				token := model.UserAccessToken{Name: tc.name, TokenHash: model.AccessTokenFingerprint(raw), TokenHint: model.AccessTokenHint(raw)}
				require.NoError(t, token.SetScopes([]string{tc.scope}))
				require.NoError(t, model.CreateUserAccessToken(user.Id, &token, service.AccessTokenMaxPerUser))
				req.Header.Set("Authorization", "Bearer "+raw)
			}
			recorder := httptest.NewRecorder()
			engine.ServeHTTP(recorder, req)
			assert.Equal(t, tc.want, recorder.Code)
			if tc.want == http.StatusOK || readScope == "log:read" {
				assert.Contains(t, recorder.Header().Get("Cache-Control"), "no-store")
			}
		})
	}
}

func TestAccessTokenCatalogCoversEveryPermission(t *testing.T) {
	catalog := service.AccessTokenCatalog(1, common.RoleRootUser)
	scopes := map[string]bool{}
	resources := map[string]int{}
	for _, group := range catalog {
		for _, resource := range group.Resources {
			resources[resource.Resource]++
			for _, action := range resource.Actions {
				scopes[resource.Resource+":"+action.Action] = true
			}
		}
	}
	for _, permission := range authz.AllPermissions() {
		assert.True(t, scopes[service.AccessTokenScopeOf(permission)], "root catalog lacks %s", service.AccessTokenScopeOf(permission))
	}
	for resource, count := range resources {
		assert.Equal(t, 1, count, "resource %s appears in more than one catalog entry", resource)
	}
}

// spec 252：生图/媒体任务与问卷等此前未登记的路由，其作用域必须能在令牌
// 目录里被授予，否则 scoped 令牌永远勾不到对应权限（等于没接线）。
func TestAccessTokenCatalogExposesRouteScopes(t *testing.T) {
	var granted map[string]bool
	for _, role := range []int{common.RoleAdminUser, common.RoleRootUser} {
		catalog := service.AccessTokenCatalog(1, role)
		if granted == nil {
			granted = map[string]bool{}
		}
		for _, group := range catalog {
			for _, resource := range group.Resources {
				for _, action := range resource.Actions {
					granted[resource.Resource+":"+action.Action] = true
				}
			}
		}
	}

	for _, scope := range []string{
		"usage:read", "usage:write",
		"wallet:read", "wallet:write",
		"model:read", "model:write",
		"option:read", "option:write",
		"user:read", "user:write",
		"billing:read", "billing:write",
		"account_security:read", "account_security:write",
		"ops:read", "ops:write",
		"survey:read", "survey:write",
	} {
		assert.True(t, granted[scope], "access token catalog lacks %s", scope)
	}
}

func TestAccessTokenVerificationScopesAreAllListed(t *testing.T) {
	files, err := filepath.Glob("../service/*.go")
	require.NoError(t, err)
	fileSet := token.NewFileSet()
	var scopes []string
	for _, file := range files {
		if strings.HasSuffix(file, "_test.go") {
			continue
		}
		parsed, err := parser.ParseFile(fileSet, file, nil, 0)
		require.NoError(t, err)
		for _, declaration := range parsed.Decls {
			general, ok := declaration.(*ast.GenDecl)
			if !ok || general.Tok != token.CONST {
				continue
			}
			for _, spec := range general.Specs {
				value := spec.(*ast.ValueSpec)
				for i, name := range value.Names {
					if !strings.HasPrefix(name.Name, "VerificationScope") || i >= len(value.Values) {
						continue
					}
					literal, ok := value.Values[i].(*ast.BasicLit)
					require.True(t, ok, name.Name)
					scope, err := strconv.Unquote(literal.Value)
					require.NoError(t, err)
					scopes = append(scopes, scope)
				}
			}
		}
	}
	require.NotEmpty(t, scopes)
	for _, scope := range scopes {
		_, listed := service.AccessTokenVerificationScope(scope)
		assert.True(t, listed, "verification scope %s has no access token rule", scope)
	}
}
